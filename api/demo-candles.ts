import { demoPrices } from "../server/demo-prices.ts";

export function GET(request: Request) {
  return demoPrices(request, "candles");
}
