import { NextResponse } from 'next/server';
import { createMcpHandler } from 'mcp-handler';
import { mcpInstructions, mcpServerInfo, registerComlabsMcp } from '@/lib/mcp/register';
import { clientKey, rateLimit } from '@/lib/rate-limit';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const handler = createMcpHandler(
  (server) => {
    registerComlabsMcp(server);
  },
  {
    serverInfo: mcpServerInfo,
    instructions: mcpInstructions,
  },
);

export async function GET(request: Request) {
  if (!rateLimit(`mcp:${clientKey(request)}`, 20, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '3600' } });
  }
  return handler(request);
}

export async function POST(request: Request) {
  if (!rateLimit(`mcp:${clientKey(request)}`, 20, 60 * 60 * 1000)) {
    return NextResponse.json({ error: 'Too many requests' }, { status: 429, headers: { 'Retry-After': '3600' } });
  }
  return handler(request);
}
