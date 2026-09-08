import { NestFactory } from '@nestjs/core';
import { ValidationPipe } from '@nestjs/common';
import helmet from 'helmet';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);

  // CORS — registered before helmet so preflight requests are answered
  // immediately rather than passing through other middleware first. Every
  // caller here authenticates with a Bearer/Basic header, never a cookie,
  // so `credentials` stays off.
  const extraOrigins = process.env.CORS_ORIGIN
    ? process.env.CORS_ORIGIN.split(/[,|]/)
        .map((o) => o.trim())
        .filter(Boolean)
    : [];
  app.enableCors({
    origin: (
      origin: string | undefined,
      callback: (err: Error | null, allow?: boolean) => void,
    ) => {
      // No Origin header means a server-to-server call (facility backends,
      // curl) — never browser-originated, so it can't be a CSRF-style
      // cross-origin request. Always allowed.
      if (!origin || extraOrigins.includes(origin)) {
        callback(null, true);
      } else {
        callback(null, false);
      }
    },
    methods: ['GET', 'HEAD', 'POST', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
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
