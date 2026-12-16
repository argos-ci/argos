import { CloudIcon } from "lucide-react";
import {
  parseAsBoolean,
  parseAsString,
  parseAsStringEnum,
  type Values,
} from "nuqs";

import { DeploymentStatusDot } from "@/containers/DeploymentBadges";
import { DeploymentEnvironment, DeploymentStatus } from "@/gql/graphql";
import { BrandShield } from "@/ui/BrandShield";
import { FilterSelect, type FilterOption } from "@/ui/FilterSelect";
import { SearchInput } from "@/ui/SearchInput";
import {
  deploymentEnvironmentLabels,
  deploymentStatusDescriptors,
} from "@/util/deployment";

const DeploymentEnvironments = [
  DeploymentEnvironment.Preview,
  DeploymentEnvironment.Production,
];

const DeploymentStatuses = [
  DeploymentStatus.Ready,
  DeploymentStatus.Pending,
  DeploymentStatus.Error,
];

/** Named after the fields of `DeploymentsFilterInput`, so they go to the API as they are. */
export const deploymentFiltersSchema = {
  environment: parseAsStringEnum(DeploymentEnvironments),
  status: parseAsStringEnum(DeploymentStatuses),
  external: parseAsBoolean,
  search: parseAsString,
};

export type DeploymentFiltersValue = Values<typeof deploymentFiltersSchema>;

const environmentOptions = DeploymentEnvironments.map((environment) => ({
  value: environment,
  label: deploymentEnvironmentLabels[environment],
}));

const statusOptions = DeploymentStatuses.map((status) => ({
  value: status,
  label: deploymentStatusDescriptors[status].label,
  icon: <DeploymentStatusDot status={status} />,
}));

const hostingOptions: FilterOption<"argos" | "external">[] = [
  { value: "argos", label: "Argos", icon: <BrandShield /> },
  { value: "external", label: "External", icon: <CloudIcon /> },
];

export function DeploymentFilters(props: {
  value: DeploymentFiltersValue;
  onChange: (value: Partial<DeploymentFiltersValue>) => void;
  /**
   * Off when the project doesn't host on Argos: every deployment listed is
   * then external.
   */
  showHosting: boolean;
}) {
  const { value, onChange, showHosting } = props;
  return (
    <>
      <FilterSelect
        aria-label="Environment"
        allLabel="All environments"
        options={environmentOptions}
        value={value.environment}
        onChange={(environment) => onChange({ environment })}
      />
      <FilterSelect
        aria-label="Status"
        allLabel="All statuses"
        options={statusOptions}
        value={value.status}
        onChange={(status) => onChange({ status })}
      />
      {showHosting ? (
        <FilterSelect
          aria-label="Hosting"
          allLabel="All hosts"
          options={hostingOptions}
          value={
            value.external === null
              ? null
              : value.external
                ? "external"
                : "argos"
          }
          onChange={(hosting) =>
            onChange({
              external: hosting === null ? null : hosting === "external",
            })
          }
        />
      ) : null}
      <SearchInput
        placeholder="Search branch, commit…"
        value={value.search}
        onChange={(search) => onChange({ search })}
      />
    </>
  );
}
