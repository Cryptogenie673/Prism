import { demoPrices } from "../../server/demo-prices.ts";
export default (request: Request) => demoPrices(request, "current");
