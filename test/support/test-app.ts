import { Test } from '@nestjs/testing';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { AppModule } from '../../src/app.module';
import { KEY_WRAPPING_PROVIDER } from '../../src/modules/common/crypto/encryption.types';
import { FakeKeyWrappingProvider } from '../fakes/fake-key-wrapping.provider';

export async function buildTestApp(): Promise<INestApplication> {
  const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(KEY_WRAPPING_PROVIDER)
    .useClass(FakeKeyWrappingProvider)
    .compile();

  const app = moduleRef.createNestApplication();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  await app.init();
  return app;
}
