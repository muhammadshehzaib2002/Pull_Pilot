vi.mock('../config/prisma', () => ({ default: { revokedSession: { findUnique: vi.fn(async () => null) } } }));
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io, type Socket } from 'socket.io-client';
import type { Socket as ServerSocket } from 'socket.io';
import { SocketService } from './socket';
import { AuthService } from '../services/auth.service';
import prisma from './prisma';

const server = createServer();
let origin: string;
let socketServer: ReturnType<typeof SocketService.init>;
const clients: Socket[] = [];

beforeAll(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  socketServer = SocketService.init(server);
  await new Promise<void>(resolve => { server.listen(0, '127.0.0.1', resolve); });
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterEach(() => { for (const client of clients.splice(0)) client.disconnect(); vi.mocked(prisma.revokedSession.findUnique).mockResolvedValue(null); });
afterAll(async () => {
  await new Promise<void>(resolve => { socketServer.close(() => resolve()); });
  vi.restoreAllMocks();
});

function connect(token?: string): Promise<Socket> {
  const client = io(origin, { auth: token ? { token } : {}, transports: ['websocket'],
    reconnection: false, forceNew: true, timeout: 1000 });
  clients.push(client);
  return new Promise((resolve, reject) => {
    client.once('connect', () => resolve(client));
    client.once('connect_error', reject);
  });
}

describe('live socket customer isolation', () => {
  it('safely disconnects a session that expires after authentication and keeps other users connected', async () => {
    const token = AuthService.issueToken({ userId: 'alice', githubId: '7' });
    // Session verification includes an async database lookup. Advance the
    // clock only after it succeeds, before Socket.IO calls the connection listener.
    const auth = await AuthService.verifySession(token);
    const expires = (AuthService.verifyToken(token) as typeof auth & { exp: number }).exp;
    const socket = {
      data: { auth, sessionToken: token },
      join: vi.fn(), disconnect: vi.fn(), on: vi.fn(),
    };
    const onConnection = socketServer.listeners('connection')[0]!;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(expires * 1000);
    try {
      expect(() => onConnection(socket as unknown as ServerSocket)).not.toThrow();
      expect(socket.disconnect).toHaveBeenCalledExactlyOnceWith(true);
      expect(socket.join).not.toHaveBeenCalled();
      expect(socket.on).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }

    const bob = await connect(AuthService.issueToken({ userId: 'bob', githubId: '8' }));
    const update = new Promise<any>(resolve => { bob.once('job-update:job-b', resolve); });
    await SocketService.emitStatus('bob', 'job-b', 'still connected', 'ANALYZING');
    expect(await update).toMatchObject({ message: 'still connected', status: 'ANALYZING' });
    expect(bob.connected).toBe(true);
  });

  it('rejects a revoked session and disconnects a connected session before delivering private updates', async () => {
    const token = AuthService.issueToken({ userId: 'alice', githubId: '7' });
    const connected = await connect(token);
    const privateUpdate = vi.fn();
    connected.on('job-update:private', privateUpdate);
    const disconnected = new Promise<void>(resolve => { connected.once('disconnect', () => resolve()); });
    vi.mocked(prisma.revokedSession.findUnique).mockResolvedValue({ tokenHash: 'revoked', expiresAt: new Date() });
    await SocketService.emitStatus('alice', 'private', 'private-data', 'RUNNING');
    await disconnected;
    expect(privateUpdate).not.toHaveBeenCalled();
    await expect(connect(token)).rejects.toThrow('Unauthorized');
  });
  it.each([undefined, 'forged-token'])('rejects missing or forged credentials: %#', async token => {
    await expect(connect(token)).rejects.toThrow('Unauthorized');
  });

  it('keeps private updates in signed owner rooms despite a client-requested foreign join', async () => {
    const alice = await connect(AuthService.issueToken({ userId: 'alice', githubId: '7' }));
    const bob = await connect(AuthService.issueToken({ userId: 'bob', githubId: '8' }));
    const bobPrivate = vi.fn();
    bob.on('job-update:job-a', bobPrivate);
    const bobActivities: { jobId: string }[] = [];
    bob.on('dashboard:activity', data => bobActivities.push(data));
    const aliceUpdate = new Promise<any>(resolve => { alice.once('job-update:job-a', resolve); });
    const bobSentinel = new Promise<void>(resolve => {
      bob.on('dashboard:activity', data => { if (data.jobId === 'job-b') resolve(); });
    });
    bob.emit('join', 'user:alice');
    SocketService.emitStatus('alice', 'job-a', 'private-alice-message', 'ANALYZING', { marker: 'private-alice-data' });
    SocketService.emitStatus('bob', 'job-b', 'bob-message', 'ANALYZING');
    expect(await aliceUpdate).toMatchObject({ marker: 'private-alice-data' });
    await bobSentinel;
    expect(bobPrivate).not.toHaveBeenCalled();
    expect(bobActivities.map(data => data.jobId)).toEqual(['job-b']);
    expect(JSON.stringify(bobActivities)).not.toContain('private-alice');
  });
});
