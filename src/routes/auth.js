import bcrypt from 'bcryptjs';
import { prisma } from '../models/prisma.js';
import { generateLicenseKey } from '../utils/crypto.js';

export default async function authRoutes(app) {
  // POST /auth/register
  app.post('/register', {
    schema: {
      body: {
        type: 'object',
        required: ['email', 'password', 'name'],
        properties: {
          email: { type: 'string', format: 'email' },
          password: { type: 'string', minLength: 8 },
          name: { type: 'string' },
        },
      },
    },
  }, async (req, reply) => {
    const { email, password, name } = req.body;
    const exists = await prisma.owner.findUnique({ where: { email } });
    if (exists) return reply.code(409).send({ error: 'Email already registered' });

    const passwordHash = await bcrypt.hash(password, 12);
    const owner = await prisma.owner.create({
      data: { email, passwordHash, name },
    });

    const accessToken = app.jwt.sign(
      { sub: owner.id, email: owner.email, tier: 'BASIC' },
      { expiresIn: '15m' }
    );
    const refreshToken = app.jwt.sign(
      { sub: owner.id, type: 'refresh' },
      { expiresIn: '30d' }
    );

    return reply.code(201).send({ accessToken, refreshToken, owner: { id: owner.id, email, name } });
  });

  // POST /auth/login
  app.post('/login', async (req, reply) => {
    const { email, password } = req.body;
    const owner = await prisma.owner.findUnique({
      where: { email },
      include: { subscription: true },
    });
    if (!owner) return reply.code(401).send({ error: 'Invalid credentials' });

    const valid = await bcrypt.compare(password, owner.passwordHash);
    if (!valid) return reply.code(401).send({ error: 'Invalid credentials' });

    const tier = owner.subscription?.tier || 'BASIC';
    const accessToken = app.jwt.sign(
      { sub: owner.id, email: owner.email, tier },
      { expiresIn: '15m' }
    );
    const refreshToken = app.jwt.sign(
      { sub: owner.id, type: 'refresh' },
      { expiresIn: '30d' }
    );

    await prisma.owner.update({ where: { id: owner.id }, data: { lastLoginAt: new Date() } });
    return { accessToken, refreshToken, owner: { id: owner.id, email, name: owner.name, tier } };
  });

  // GET /auth/me
  app.get('/me', { preHandler: [app.authenticate] }, async (req) => {
    const owner = await prisma.owner.findUnique({
      where: { id: req.user.sub },
      include: { subscription: true, _count: { select: { servers: true } } },
    });
    return { owner };
  });
}
