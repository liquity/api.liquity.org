import { z } from "zod";
import { COLLATERAL_TOKENS, SPHERE_API_URL } from "../constants";

const zData = <T extends z.ZodType>(schema: T) => z.object({ data: schema });

const zOptions = z.object({
  protocols: z.array(z.object({ value: z.string() })),
  underlying_assets: z.array(z.object({ value: z.string() }))
});

const zDeployment = z.object({
  network: z.string(),
  deployment: z.string().nullable().optional()
});

const zMarket = z.object({
  pool_id: z.string(),
  protocol: z.string(),
  network: z.string(),
  type: z.string(),
  underlying_symbol: z.string().nullable(),
  collateral_symbol: z.string().nullable(),
  borrow_apy: z.string().nullable(),
  total_borrow_usd: z.string().nullable()
});

const zMarkets = z.object({
  results: z.array(zMarket),
  pagination: z.object({
    pages: z.number()
  })
});

const zLoanBacking = z.object({
  backing: z.array(
    z.object({
      label: z.string(),
      percentage: z.string()
    })
  )
});

const apiFetch = async <T extends z.ZodType>(path: string, schema: T): Promise<z.infer<T>> => {
  const response = await fetch(`${SPHERE_API_URL}${path}`);

  if (!response.ok) {
    throw new Error(
      `Sphere API request failed: ${response.status} ${response.statusText} (${path})`
    );
  }

  return schema.parse(await response.json());
};

const mapWithConcurrency = async <T, R>(
  items: T[],
  limit: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> => {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;

  const worker = async () => {
    while (nextIndex < items.length) {
      const index = nextIndex++;
      results[index] = await fn(items[index]);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));

  return results;
};

const fetchDeploymentMarkets = async (protocol: string, network: string, deployment?: string) => {
  const markets: Array<z.infer<typeof zMarket>> = [];
  let page = 1;
  let pages = 1;

  do {
    const params = new URLSearchParams({ limit: "1000", page: `${page}` });
    if (deployment) params.set("deployment", deployment);

    const { data } = await apiFetch(
      `/protocol-deployment/${protocol}/${network}/markets/?${params}`,
      zData(zMarkets)
    );

    markets.push(...data.results);
    pages = data.pagination.pages;
    page += 1;
  } while (page <= pages);

  return markets;
};

const fetchAllMarkets = async () => {
  const { data: options } = await apiFetch("/markets/options/", zData(zOptions));
  const stablecoins = new Set(options.underlying_assets.map(x => x.value));
  const protocols = options.protocols
    .map(x => x.value)
    .filter(protocol => !protocol.match(/liquity/i));

  const markets = await Promise.all(
    protocols.map(async protocol => {
      const { data: deployments } = await apiFetch(
        `/protocols/${protocol}/deployments/`,
        zData(z.array(zDeployment))
      );

      const deploymentMarkets = await Promise.all(
        deployments.map(({ network, deployment }) =>
          fetchDeploymentMarkets(protocol, network, deployment ?? undefined)
        )
      );

      return deploymentMarkets.flat();
    })
  );

  return { markets: markets.flat(), stablecoins };
};

const fetchLoanBackings = async (markets: Array<z.infer<typeof zMarket>>) => {
  const marketsNeedingBacking = markets.filter(market => market.collateral_symbol === null);

  const backings = await mapWithConcurrency(marketsNeedingBacking, 8, async market => {
    const { data } = await apiFetch(
      `/market/${market.protocol}/${market.network}/${market.pool_id}/loan-backing/`,
      zData(zLoanBacking)
    );

    return [market.pool_id, data.backing] as const;
  });

  return new Map(backings);
};

export const fetchDefiAvgBorrowRates = async () => {
  const { markets, stablecoins } = await fetchAllMarkets();

  const eligibleMarkets = markets.filter(
    market =>
      market.underlying_symbol !== null &&
      stablecoins.has(market.underlying_symbol) &&
      market.borrow_apy !== null &&
      market.total_borrow_usd !== null &&
      Number(market.total_borrow_usd) > 0
  );

  const loanBackings = await fetchLoanBackings(eligibleMarkets);

  return COLLATERAL_TOKENS.map(collateral => {
    const rows = eligibleMarkets.flatMap(market => {
      const borrowApy = Number(market.borrow_apy);
      const totalBorrowUsd = Number(market.total_borrow_usd);

      if (market.collateral_symbol === collateral)
        return [
          {
            borrowApy,
            totalBorrowUsd
          }
        ];

      if (market.collateral_symbol === null) {
        // Multi-collateral markets (Aave, SparkLend, etc.) don't have a single collateral_symbol.
        // We split their borrow according to the market's loan-backing composition.

        const backing = loanBackings.get(market.pool_id)?.find(x => x.label === collateral);
        if (!backing) return [];

        return [
          {
            borrowApy,
            totalBorrowUsd: totalBorrowUsd * Number(backing.percentage)
          }
        ];
      }

      return [];
    });

    const totalDebt = rows.reduce((sum, row) => sum + row.totalBorrowUsd, 0);
    const weightedRate = rows.reduce((sum, row) => sum + row.borrowApy * row.totalBorrowUsd, 0);

    if (totalDebt === 0) {
      throw new Error(`No stablecoin borrow markets found for collateral ${collateral}`);
    }

    return {
      collateral,
      defi_avg_borrow_rate: weightedRate / totalDebt
    };
  });
};
