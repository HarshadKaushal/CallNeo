import type { ValidationPipeOptions } from '@nestjs/common';

// the frontend origin allowed by both the REST API and the socket gateway
export const CORS_ORIGINS = ['http://localhost:3000'];

// shared by the global REST pipe (main.ts) and the socket gateway
export const validationPipeOptions: ValidationPipeOptions = {
  whitelist: true, //remove the properties that are not in DTOs
  forbidNonWhitelisted: true, //instead of silently removing, return 400 if extra field appear
  transform: true, //make body a real DTO instance
};

//this function basically catches the error from the server that the browser expects to see
export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : 'Something went wrong';
}
