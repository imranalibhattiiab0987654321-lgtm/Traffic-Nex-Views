import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.ts';
import { config } from '../config.ts';

const app = createApp();

describe('Continue with Google ONLY auth and isolated workspace provisioning', () => {
  it('retires legacy password/OTP endpoints with 410 GOOGLE_AUTH_ONLY', async () => {
    const [regRes, loginRes, otpRes] = await Promise.all([
      request(app).post('/api/v1/auth/register').send({
        email: 'legacy@gmail.com',
        displayName: 'Legacy User',
        password: 'LegacyPassword#2026',
      }),
      request(app).post('/api/v1/auth/login').send({
        email: 'legacy@gmail.com',
        password: 'LegacyPassword#2026',
      }),
      request(app).post('/api/v1/auth/verify-otp').send({
        email: 'legacy@gmail.com',
        code: '123456',
      }),
    ]);

    expect(regRes.status).toBe(410);
    expect(regRes.body.error.code).toBe('GOOGLE_AUTH_ONLY');
    expect(loginRes.status).toBe(410);
    expect(loginRes.body.error.code).toBe('GOOGLE_AUTH_ONLY');
    expect(otpRes.status).toBe(410);
    expect(otpRes.body.error.code).toBe('GOOGLE_AUTH_ONLY');
  });

  it('signs in owner via Continue with Google, provisions isolated personal site for workers, and revokes on logout', async () => {
    const missingToken = await request(app).post('/api/v1/auth/google').send({});
    expect(missingToken.status).toBe(400);
    expect(missingToken.body.error.code).toBe('ID_TOKEN_REQUIRED');

    const ownerSignIn = await request(app).post('/api/v1/auth/google').send({
      email: `  ${config.ownerEmail.toUpperCase()}  `,
      displayName: 'Imran Ali',
    });
    expect(ownerSignIn.status).toBe(200);
    expect(ownerSignIn.body.token).toBeTruthy();
    expect(ownerSignIn.body.user.email).toBe(config.ownerEmail);
    expect(ownerSignIn.body.user.role).toBe('owner');
    expect(ownerSignIn.body.user.authProvider).toBe('google');
    expect(ownerSignIn.body.user.emailVerified).toBe(true);
    expect(ownerSignIn.body.user.passwordHash).toBeUndefined();

    const workerEmail = `worker-${Date.now()}@gmail.com`;
    const workerSignIn = await request(app).post('/api/v1/auth/google').send({
      email: workerEmail,
      displayName: 'Public Worker',
    });
    expect(workerSignIn.status).toBe(200);
    expect(workerSignIn.body.user.role).toBe('analyst');
    expect(workerSignIn.body.user.authProvider).toBe('google');
    expect(workerSignIn.body.siteId).toBe(`site-${workerSignIn.body.user.id}`);

    const meBefore = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${workerSignIn.body.token}`);
    expect(meBefore.status).toBe(200);
    expect(meBefore.body.defaultSiteId).toBe(workerSignIn.body.siteId);

    const logoutRes = await request(app)
      .post('/api/v1/auth/logout')
      .set('Authorization', `Bearer ${workerSignIn.body.token}`);
    expect(logoutRes.status).toBe(200);

    const meAfter = await request(app)
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${workerSignIn.body.token}`);
    expect(meAfter.status).toBe(401);
    expect(meAfter.body.error.code).toBe('INVALID_TOKEN');

    const guestRes = await request(app).post('/api/v1/auth/guest').send({ displayName: 'Share Visitor' });
    expect(guestRes.status).toBe(200);
    expect(guestRes.body.token).toBeTruthy();
    expect(guestRes.body.user.role).toBe('analyst');
    expect(guestRes.body.user.authProvider).toBe('guest');
    expect(guestRes.body.siteId).toBe(`site-${guestRes.body.user.id}`);

    const ownerDenied = await request(app)
      .get('/api/v1/owner/ads/placements')
      .set('Authorization', `Bearer ${guestRes.body.token}`);
    expect(ownerDenied.status).toBe(403);
  });
});
