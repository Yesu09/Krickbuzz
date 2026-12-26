import crypto from 'node:crypto';
import { Router } from 'express';
import { hashPassword, verifyPassword, signAuthToken, sanitizeUser, requireAuth } from '../middleware/auth.js';

export function createAuthRouter({ store }) {
  const router = Router();

  router.post('/auth/signup', async (req, res, next) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const name = String(req.body?.name || '').trim();

      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        return res.status(400).json({ error: 'Valid email is required' });
      }
      if (password.length < 6) {
        return res.status(400).json({ error: 'Password must be at least 6 characters' });
      }
      if (!name || name.length < 2) {
        return res.status(400).json({ error: 'Name must be at least 2 characters' });
      }

      // Public signup strictly assigns the 'fan' role regardless of client payload
      const user = await store.createUser({
        id: crypto.randomUUID(),
        email,
        name: name.slice(0, 60),
        passwordHash: hashPassword(password),
        role: 'fan',
      });

      const token = signAuthToken(user);
      return res.status(201).json({
        token,
        user: sanitizeUser(user),
      });
    } catch (err) {
      if (err.code === 'DUPLICATE_EMAIL') {
        return res.status(409).json({ error: 'An account with this email already exists' });
      }
      return next(err);
    }
  });

  router.post('/auth/login', async (req, res, next) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');

      if (!email || !password) {
        return res.status(400).json({ error: 'Email and password are required' });
      }

      const user = await store.getUserByEmail(email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return res.status(401).json({ error: 'Invalid email or password' });
      }

      const token = signAuthToken(user);
      return res.json({
        token,
        user: sanitizeUser(user),
      });
    } catch (err) {
      return next(err);
    }
  });

  router.get('/auth/me', requireAuth(store), (req, res) => {
    res.json({ user: req.user });
  });

  return router;
}
