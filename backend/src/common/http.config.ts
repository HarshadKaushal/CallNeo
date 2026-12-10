import type { ValidationPipeOptions } from '@nestjs/common';

// the frontend origins allowed by both the REST API and the socket gateway (CORS_ORIGINS, comma-separated).
// a function, not a constant: the gateway decorator runs before ConfigModule has loaded .env
export function corsOrigin(
  origin: string | undefined,
  callback: (err: Error | null, allow?: boolean) => void,
) {
  const allowed = (process.env.CORS_ORIGINS || 'http://localhost:3000')
    .split(',')
    .map((o) => o.trim());
  callback(null, !origin || allowed.includes(origin));
}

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
