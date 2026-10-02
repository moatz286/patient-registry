import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import type { Request, Response, NextFunction } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';

// Khartoum time is the platform default: logs and any local-time formatting use
// it unless TZ is set explicitly (the Dockerfile sets it too). Sudan is UTC+2
// all year with no daylight saving. Stored timestamps stay UTC instants.
process.env.TZ ??= 'Africa/Khartoum';

async function bootstrap() {
  // rawBody: true — needed to verify Meta's X-Hub-Signature-256 header on
  // the inbound WhatsApp webhook, which is computed over the exact raw
  // bytes Meta sent, not the re-serialized parsed body.
  const app = await NestFactory.create(AppModule, { rawBody: true });

  // CORS, handled explicitly rather than via app.enableCors()/the `cors`
  // package — under this stack (NestJS 11 + Express 5), that combination
  // silently never intercepts the OPTIONS preflight at all: it falls
  // through to the router, which 404s (no controller has an OPTIONS
  // handler), so the browser never sees an Access-Control-Allow-Origin
  // header. Registered before helmet so preflight requests are answered
  // immediately. Every real caller here authenticates with a
  // Bearer/Basic header, never a cookie, so no Access-Control-Allow-
  // Credentials is sent.
  const extraOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(/[,|]/)
        .map((o) => o.trim())
        .filter(Boolean)
    : [];
  app.use((req: Request, res: Response, next: NextFunction) => {
    const origin = req.headers.origin;
    // No Origin header means a server-to-server call (facility backends,
    // curl) — never browser-originated, so nothing to allow-list here.
    if (origin && extraOrigins.includes(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Vary', 'Origin');
    }
    res.setHeader(
      'Access-Control-Allow-Methods',
      'GET, HEAD, POST, DELETE, OPTIONS',
    );
    res.setHeader(
      'Access-Control-Allow-Headers',
      'Content-Type, Authorization',
    );
    if (req.method === 'OPTIONS') {
      res.statusCode = 204;
      res.end();
      return;
    }
    next();
  });

  app.use(helmet());
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.listen(process.env.PORT ?? 8080);
}
void bootstrap();
