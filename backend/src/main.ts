import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { CORS_ORIGINS, validationPipeOptions } from './common/http.config.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalPipes(new ValidationPipe(validationPipeOptions));
  app.enableCors({
    origin: CORS_ORIGINS,
  })
  await app.listen(5000);
}
bootstrap();
