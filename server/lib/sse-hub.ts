import crypto from 'node:crypto';
import type { Response } from 'express';

interface TicketRecord {
  userId: string;
  siteId: string;
  expiresAt: number;
}

interface SseClient {
  id: string;
  siteId: string;
  res: Response;
}

export class RealtimeHub {
  private readonly tickets = new Map<string, TicketRecord>();
  private readonly clients = new Map<string, SseClient>();

  issueTicket(userId: string, siteId: string): { ticket: string; expiresAt: number } {
    const ticket = crypto.randomBytes(24).toString('base64url');
    const expiresAt = Date.now() + 60_000;
    this.tickets.set(ticket, { userId, siteId, expiresAt });
    return { ticket, expiresAt };
  }

  consumeTicket(ticket: string): TicketRecord | null {
    const rec = this.tickets.get(ticket);
    this.tickets.delete(ticket);
    if (!rec || rec.expiresAt < Date.now()) {
      return null;
    }
    return rec;
  }

  addClient(siteId: string, res: Response): string {
    const id = crypto.randomUUID();
    this.clients.set(id, { id, siteId, res });
    return id;
  }

  removeClient(id: string): void {
    this.clients.delete(id);
  }

  broadcast(siteId: string, event: string, payload: unknown): void {
    const line = `event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const client of this.clients.values()) {
      if (client.siteId === siteId || client.siteId === '*') {
        client.res.write(line);
      }
    }
  }
}

export const realtimeHub = new RealtimeHub();
