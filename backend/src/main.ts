import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module.js';
import { corsOrigin, validationPipeOptions } from './common/http.config.js';

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  app.useGlobalPipes(new ValidationPipe(validationPipeOptions));
  app.enableCors({
    origin: corsOrigin,
  })
  await app.listen(Number(process.env.PORT) || 5000);
}
bootstrap();
