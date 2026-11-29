import { NextResponse } from 'next/server';
import axios from 'axios';

// Only the PoB paste sites pob-decoder.ts resolves links for. Anything else is refused, so this
// route can't be used to make the server fetch arbitrary (e.g. internal-network) URLs.
const ALLOWED = [
  /^https:\/\/pob\.party\/pob\/[A-Za-z0-9_-]+\/raw$/,
  /^https:\/\/pobb\.in\/[A-Za-z0-9_-]+\/raw$/,
  /^https:\/\/pastebin\.com\/raw\/[A-Za-z0-9_-]+$/,
];

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const url = searchParams.get('url');

  if (!url || !ALLOWED.some(r => r.test(url))) {
    return NextResponse.json({ error: 'Only pobb.in, pob.party and pastebin links are supported' }, { status: 400 });
  }

  try {
    const response = await axios.get(url, {
      headers: { 'User-Agent': 'poe-optimizer-local/1.0' },
      responseType: 'text',
      timeout: 15_000,
      maxRedirects: 0,
      maxContentLength: 5_000_000,
    });

    return new NextResponse(response.data, {
      status: 200,
      headers: { 'Content-Type': 'text/plain' },
    });
  } catch (error: any) {
    console.error('Error proxying PoB request:', error.message);
    return NextResponse.json({ error: 'Failed to fetch PoB data' }, { status: 500 });
  }
}
