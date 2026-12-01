import { formatISODay } from "@argos/util/date";

import type { TimeSeriesGroupBy } from "@/gql/graphql";

export function getCSVName(props: {
  account: string;
  unit: string;
  from: Date;
  to: Date;
  groupBy: TimeSeriesGroupBy;
}) {
  const { account, unit, from, to, groupBy } = props;
  const fromStr = formatISODay(from);
  const toStr = formatISODay(to);
  return `${account}-${unit}-${fromStr}-${toStr}-${groupBy}.csv`;
}
