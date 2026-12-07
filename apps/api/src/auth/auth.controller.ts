import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { AllowMfaPending, Auth, AuthContext, NoOrg, Public } from '../common/auth-context';
import { SESSION_COOKIE } from '../common/auth.guard';
import { emailSchema, parse, passwordSchema, uuid } from '../common/validation';
import { AuthService, ClientInfo } from './auth.service';
import { verifyTurnstile } from './turnstile';

const client = (req: Request): ClientInfo => ({ ip: req.ip ?? null, userAgent: req.headers['user-agent'] ?? null });
const GENERIC = { message: 'Se os dados estiverem corretos, você receberá um e-mail em instantes.' };

export function setSessionCookie(res: Response, token: string) {
  res.cookie(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: (process.env.APP_URL ?? '').startsWith('https://'),
    sameSite: 'lax',
    path: '/',
    maxAge: 1000 * 60 * 60 * 24 * 14,
  });
}

@Controller('auth')
export class AuthController {
  constructor(private auth: AuthService) {}

  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('signup')
  async signup(@Body() body: unknown, @Req() req: Request) {
    const b = parse(z.object({
      name: z.string().trim().min(2).max(120),
      email: emailSchema,
      password: passwordSchema,
      orgName: z.string().trim().min(2, 'Informe o nome do escritório').max(160),
      acceptTerms: z.literal(true, { message: 'É preciso aceitar os termos de uso e a política de privacidade' }),
      turnstileToken: z.string().optional(),
    }), body);
    await verifyTurnstile(b.turnstileToken, req.ip ?? null);
    await this.auth.signup(b, client(req));
    return { message: 'Enviamos um link de confirmação para o seu e-mail.' };
  }

  @Public() @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('resend-verification') @HttpCode(200)
  async resend(@Body() body: unknown) {
    await this.auth.resendVerification(parse(z.object({ email: emailSchema }), body).email);
    return GENERIC;
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('verify-email') @HttpCode(200)
  verify(@Body() body: unknown, @Req() req: Request) {
    return this.auth.verifyEmail(parse(z.object({ token: z.string().min(10) }), body).token, client(req));
  }

  @Public() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('login') @HttpCode(200)
  async login(@Body() body: unknown, @Req() req: Request, @Res({ passthrough: true }) res: Response) {
    const b = parse(z.object({ email: emailSchema, password: z.string().min(1).max(200) }), body);
    const r = await this.auth.login(b.email, b.password, client(req));
    setSessionCookie(res, r.token);
    return { mfaRequired: r.mfaRequired };
  }

  @AllowMfaPending() @NoOrg() @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('mfa/verify') @HttpCode(200)
  async mfaVerify(@Auth() a: AuthContext, @Body() body: unknown) {
    await this.auth.mfaVerifyLogin(a, parse(z.object({ code: z.string().min(6).max(8) }), body).code);
    return { ok: true };
  }

  @AllowMfaPending() @NoOrg()
  @Post('logout') @HttpCode(200)
  async logout(@Auth() a: AuthContext, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(a.sessionId);
    res.clearCookie(SESSION_COOKIE, { path: '/' });
    return { ok: true };
  }

  @Public() @Throttle({ default: { limit: 3, ttl: 60_000 } })
  @Post('forgot-password') @HttpCode(200)
  async forgot(@Body() body: unknown) {
    await this.auth.forgotPassword(parse(z.object({ email: emailSchema }), body).email);
    return GENERIC;
  }

  @Public() @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('reset-password') @HttpCode(200)
  async reset(@Body() body: unknown, @Req() req: Request) {
    const b = parse(z.object({ token: z.string().min(10), password: passwordSchema }), body);
    await this.auth.resetPassword(b.token, b.password, client(req));
    return { message: 'Senha redefinida. Entre com a nova senha.' };
  }

  @NoOrg() @Get('me')
  me(@Auth() a: AuthContext) {
    return this.auth.me(a);
  }

  @NoOrg() @Post('select-org') @HttpCode(200)
  async selectOrg(@Auth() a: AuthContext, @Body() body: unknown) {
    await this.auth.selectOrg(a, parse(z.object({ orgId: uuid }), body).orgId);
    return { ok: true };
  }

  @NoOrg() @Patch('preferences')
  async prefs(@Auth() a: AuthContext, @Body() body: unknown) {
    const p = parse(z.object({
      name: z.string().trim().min(2).max(120),
      locale: z.enum(['pt-BR', 'en-US']),
      timezone: z.string().max(64).refine((tz) => { try { new Intl.DateTimeFormat('pt-BR', { timeZone: tz }); return true; } catch { return false; } }, 'Fuso inválido'),
      dateFormat: z.enum(['dd/MM/yyyy', 'yyyy-MM-dd', 'MM/dd/yyyy']),
      tableDensity: z.enum(['comfortable', 'compact']),
      theme: z.enum(['light', 'dark', 'system']),
      notifyPrefs: z.record(z.string(), z.boolean()),
    }).partial(), body);
    await this.auth.updatePreferences(a, p);
    return { ok: true };
  }

  @NoOrg() @Post('change-password') @HttpCode(200)
  async changePassword(@Auth() a: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ current: z.string().min(1), password: passwordSchema }), body);
    await this.auth.changePassword(a, b.current, b.password);
    return { ok: true };
  }

  @NoOrg() @Get('sessions')
  sessions(@Auth() a: AuthContext) {
    return this.auth.listSessions(a);
  }

  @NoOrg() @Delete('sessions/:id')
  async revoke(@Auth() a: AuthContext, @Param('id') id: string) {
    await this.auth.revokeSession(a, parse(uuid, id));
    return { ok: true };
  }

  @NoOrg() @Post('sessions/revoke-others') @HttpCode(200)
  revokeOthers(@Auth() a: AuthContext) {
    return this.auth.revokeOtherSessions(a);
  }

  @NoOrg() @Post('mfa/setup') @HttpCode(200)
  mfaSetup(@Auth() a: AuthContext) {
    return this.auth.mfaSetup(a);
  }

  @NoOrg() @Post('mfa/enable') @HttpCode(200)
  async mfaEnable(@Auth() a: AuthContext, @Body() body: unknown) {
    await this.auth.mfaEnable(a, parse(z.object({ code: z.string().min(6).max(8) }), body).code);
    return { ok: true };
  }

  @NoOrg() @Post('mfa/disable') @HttpCode(200)
  async mfaDisable(@Auth() a: AuthContext, @Body() body: unknown) {
    const b = parse(z.object({ code: z.string().min(6).max(8), password: z.string().min(1) }), body);
    await this.auth.mfaDisable(a, b.code, b.password);
    return { ok: true };
  }
}
