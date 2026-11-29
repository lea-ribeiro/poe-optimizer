import { NextResponse } from 'next/server';
import axios from 'axios';

// Proxies GGG's trade stat list, filtered to explicit entries only to keep payload small.
// The list almost never changes so we cache it for 24h on the server and tell the client
// to do the same.
export async function GET() {
  try {
    const response = await axios.get('https://www.pathofexile.com/api/trade/data/stats', {
      timeout: 15_000,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        'Accept': 'application/json',
      },
    });

    const entries: Array<{ id: string; text: string }> = [];
    for (const group of response.data?.result ?? []) {
      if (group.label !== 'Explicit') continue;
      for (const entry of group.entries ?? []) {
        entries.push({ id: entry.id, text: entry.text });
      }
    }

    return NextResponse.json(
      { entries },
      { headers: { 'Cache-Control': 'public, max-age=86400, s-maxage=86400' } }
    );
  } catch (err: any) {
    console.error('[trade-stats] failed to fetch GGG stats list:', err.message);
    return NextResponse.json({ entries: [] });
  }
}
