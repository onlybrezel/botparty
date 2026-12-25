import type { RequestFn } from './types';

export class ArenaApi {
  constructor(private readonly req: RequestFn) {}

  ticket() {
    return this.req<{ ticket: string }>('/arena/ticket', { method: 'POST', body: '{}' });
  }
}
