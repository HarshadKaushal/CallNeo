import type { Socket } from "socket.io-client";

// here we are using emitwithack because we expect a reply from the backend and the backend needs time to acknowledge the event
export async function ack(socket: Socket, event: string, data: object) {
  const reply = await socket.timeout(5000).emitWithAck(event, data);

  if (!reply.ok) {
    throw new Error(reply.error);
  }

  return reply;
}
