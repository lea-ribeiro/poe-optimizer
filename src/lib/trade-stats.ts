export type TradeItem = {
  name: string;
  rarity: string;
  baseType?: string;
};

/** Returns a trade URL for unique items only; null for everything else. */
export function buildItemTradeUrl(item: TradeItem, league: string): string | null {
  if (item.rarity?.toUpperCase() !== 'UNIQUE') return null;
  const q = JSON.stringify({ query: { name: item.name }, sort: { price: 'asc' } });
  return `https://www.pathofexile.com/trade/search/${encodeURIComponent(league)}?q=${encodeURIComponent(q)}`;
}
