import { formatAmount } from "@ai-leash/core/transcript";
import type { AgentQuota, SpendRow } from "@ai-leash/core/types";
import {
  AI_CREDITS,
  type BreakdownRow,
  filterSpend,
  MAX_NAV_PANEL_AGENTS,
  NO_PROJECT,
  navPanelAgentIds,
  PERIOD_LABELS,
  type Period,
  type PeriodRange,
  PREMIUM_REQUESTS,
  spendFilterOptions,
  summarizeSpend,
  toggleNavPanelAgent,
} from "@ai-leash/core/workspace";
import { Card } from "@astryxdesign/core/Card";
import { CheckboxInput } from "@astryxdesign/core/CheckboxInput";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Selector } from "@astryxdesign/core/Selector";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Switch } from "@astryxdesign/core/Switch";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ChartColumn, Gauge, PanelLeft } from "lucide-react";
import { useState } from "react";
import { QuotaDetails } from "../panels/QuotaDetails";
import Chart from "../primitives/Chart";
import type { PreferencesProps } from "./preferencesProps";
import { SettingsCard, SettingsRow } from "./SettingsCard";

type AgentName = (id: string, fallback: string) => string;

const styles = stylex.create({
  tileValue: { fontVariantNumeric: "tabular-nums" },
});

const TURNS = "turns";
const ALL = "~all";

// A project's name in the filter and the breakdown.
function projectLabel(projectId: string | null, name: string | null): string {
  return name ?? (projectId ? "Removed project" : "No project");
}

// A unit's name on its tile, chart switch and column.
function unitName(unit: string): string {
  if (unit === TURNS) return "Turns";
  if (unit === PREMIUM_REQUESTS) return "Premium requests";
  if (unit === AI_CREDITS) return "AI credits";
  return /^[A-Z]{3}$/.test(unit) ? `Cost (${unit})` : unit;
}

// A unit's amount: money in its currency, the rest as plain numbers.
function unitValue(unit: string, amount: number): string {
  if (/^[A-Z]{3}$/.test(unit)) return formatAmount({ amount, unit });
  return amount.toLocaleString(undefined, { maximumFractionDigits: 2 });
}

function NavPanelCard({
  values,
  onChange,
}: PreferencesProps<"showUsageInSidebar">) {
  return (
    <SettingsCard title="Nav panel">
      <SettingsRow
        title="Show usage in the nav panel"
        icon={PanelLeft}
        description="A small card for each of up to two agents above Settings (pick them under Limits), with a bar for each of its main limits. Hover a card for the details."
        control={
          <Switch
            label="Show usage in the nav panel"
            isLabelHidden
            value={values.showUsageInSidebar}
            onChange={(showUsageInSidebar) => onChange({ showUsageInSidebar })}
          />
        }
      />
    </SettingsCard>
  );
}

// Under each agent's name, "Show in nav panel": at most two are checked, and
// once two are the others are disabled, saying why.
function LimitsCard({
  quotas,
  agentName,
  now,
  values,
  onChange,
}: {
  quotas: AgentQuota[];
  agentName: AgentName;
  now: number;
} & PreferencesProps<"sidebarUsageAgents">) {
  const shown = navPanelAgentIds(quotas, values.sidebarUsageAgents);
  const isFull = shown.length >= MAX_NAV_PANEL_AGENTS;
  return (
    <SettingsCard title="Limits">
      {quotas.length === 0 ? (
        <VStack padding={4}>
          <EmptyState
            isCompact
            icon={<Icon icon={Gauge} color="secondary" />}
            title="No limits reported yet"
            description="An agent that reports its account's limits shows them here once a thread with it starts."
          />
        </VStack>
      ) : (
        quotas.map((quota) => (
          // Compact: a small heading, then a tight row per meter.
          <VStack
            key={quota.agent.id}
            paddingInline={4}
            paddingBlock={3}
            gap={1.5}
          >
            <HStack justify="between" vAlign="center" gap={2}>
              <Text type="supporting" weight="medium" maxLines={1}>
                {agentName(quota.agent.id, quota.agent.name)}
              </Text>
              <CheckboxInput
                label="Show in nav panel"
                size="sm"
                value={shown.includes(quota.agent.id)}
                isDisabled={isFull && !shown.includes(quota.agent.id)}
                disabledMessage="The nav panel shows two agents at most: uncheck one first."
                onChange={(isChecked) =>
                  onChange({
                    sidebarUsageAgents: toggleNavPanelAgent(
                      shown,
                      quota.agent.id,
                      isChecked,
                    ),
                  })
                }
              />
            </HStack>
            <QuotaDetails quota={quota} now={now} />
          </VStack>
        ))
      )}
    </SettingsCard>
  );
}

/** What was spent in `range`, the `period` picked. */
export interface SpendReport {
  period: Period;
  onPeriodChange: (period: Period) => void;
  range: PeriodRange;
  rows: SpendRow[];
  isLoading: boolean;
  error: unknown;
}

function SpendCard({
  period,
  onPeriodChange,
  range,
  rows,
  isLoading,
  error,
  agentName,
}: SpendReport & { agentName: AgentName }) {
  // Project and agent, on the ledger's own links; not kept past the page.
  // A pick with no spend in the period reads as All.
  const options = spendFilterOptions(rows);
  const [pickedProject, setPickedProject] = useState(ALL);
  const [pickedAgent, setPickedAgent] = useState(ALL);
  const project = options.projects.some((p) => p.value === pickedProject)
    ? pickedProject
    : ALL;
  const agent = options.agents.includes(pickedAgent) ? pickedAgent : ALL;
  const summary = summarizeSpend(
    filterSpend(rows, {
      project: project === ALL ? null : project,
      agent: agent === ALL ? null : agent,
    }),
    range,
  );
  const chartUnits = [...summary.units, TURNS];
  const [picked, setPicked] = useState<string | null>(null);
  const chartUnit =
    picked && chartUnits.includes(picked) ? picked : chartUnits[0];
  const chartValues =
    chartUnit === TURNS ? summary.turnSeries : summary.series[chartUnit];

  const columns: TableColumn<BreakdownRow>[] = [
    {
      key: "project",
      header: "Project",
      renderCell: (r) => projectLabel(r.projectId, r.projectName),
    },
    {
      key: "agent",
      header: "Agent",
      renderCell: (r) =>
        r.agentId ? agentName(r.agentId, r.agentId) : "Unknown",
    },
    { key: "model", header: "Model", renderCell: (r) => r.model ?? "—" },
    {
      key: "turns",
      header: "Turns",
      align: "end",
      renderCell: (r) => r.turns.toLocaleString(),
    },
    ...summary.units.map(
      (unit): TableColumn<BreakdownRow> => ({
        key: `unit-${unit}`,
        header: unitName(unit),
        align: "end",
        renderCell: (r) =>
          r.amounts[unit] != null ? unitValue(unit, r.amounts[unit]) : "—",
      }),
    ),
  ];

  let body: React.ReactNode;
  if (isLoading) {
    body = (
      <VStack gap={3}>
        <Skeleton height={64} />
        <Skeleton height={160} index={1} />
      </VStack>
    );
  } else if (error) {
    body = (
      <EmptyState
        isCompact
        icon={<Icon icon={ChartColumn} color="secondary" />}
        title="Couldn't read the usage ledger"
        description={String(error)}
      />
    );
  } else if (summary.turns === 0) {
    body = (
      <EmptyState
        isCompact
        icon={<Icon icon={ChartColumn} color="secondary" />}
        title={
          project === ALL && agent === ALL
            ? "Nothing spent in this period"
            : "Nothing spent here in this period"
        }
        description="Turns show up here as agents report their usage, including threads that were cleared or deleted since."
      />
    );
  } else {
    body = (
      <VStack gap={4}>
        <Grid columns={{ minWidth: 140 }} gap={2}>
          {[...summary.units, TURNS].map((unit) => (
            <Card key={unit} padding={3}>
              <VStack gap={0.5}>
                {/* One line each; a tile too narrow truncates (with a
                    tooltip) rather than wrapping the figure. */}
                <Text type="supporting" color="secondary" maxLines={1}>
                  {unitName(unit)}
                </Text>
                <Text
                  size="xl"
                  weight="medium"
                  maxLines={1}
                  xstyle={styles.tileValue}
                >
                  {unit === TURNS
                    ? summary.turns.toLocaleString()
                    : unitValue(unit, summary.totals[unit])}
                </Text>
              </VStack>
            </Card>
          ))}
        </Grid>
        <VStack gap={2}>
          {chartUnits.length > 1 && (
            <SegmentedControl
              label="Chart"
              size="sm"
              value={chartUnit}
              onChange={setPicked}
            >
              {chartUnits.map((unit) => (
                <SegmentedControlItem
                  key={unit}
                  label={unitName(unit)}
                  value={unit}
                />
              ))}
            </SegmentedControl>
          )}
          <Chart
            kind="bar"
            labels={range.buckets.map((b) => b.label)}
            series={[{ name: unitName(chartUnit), values: chartValues }]}
            height={160}
            label={`${unitName(chartUnit)}, ${PERIOD_LABELS[period].toLowerCase()}`}
          />
        </VStack>
        <Table
          data={summary.breakdown}
          columns={columns}
          idKey="key"
          density="compact"
        />
      </VStack>
    );
  }

  return (
    <SettingsCard title="Spend">
      <VStack padding={4} gap={4}>
        <HStack gap={2} vAlign="center" wrap="wrap">
          <SegmentedControl
            label="Period"
            size="sm"
            value={period}
            onChange={(v) => onPeriodChange(v as Period)}
          >
            <SegmentedControlItem label="Day" value="day" />
            <SegmentedControlItem label="Week" value="week" />
            <SegmentedControlItem label="Month" value="month" />
          </SegmentedControl>
          <Selector
            label="Project"
            isLabelHidden
            size="sm"
            variant="secondary"
            width={180}
            value={project}
            onChange={setPickedProject}
            options={[
              { value: ALL, label: "All projects" },
              ...options.projects.map((p) => ({
                value: p.value,
                label: projectLabel(
                  p.value === NO_PROJECT ? null : p.value,
                  p.name,
                ),
              })),
            ]}
          />
          <Selector
            label="Agent"
            isLabelHidden
            size="sm"
            variant="secondary"
            width={160}
            value={agent}
            onChange={setPickedAgent}
            options={[
              { value: ALL, label: "All agents" },
              ...options.agents
                .map((id) => ({ value: id, label: agentName(id, id) }))
                .sort((a, b) => a.label.localeCompare(b.label)),
            ]}
          />
        </HStack>
        <Text type="supporting" color="secondary">
          {PERIOD_LABELS[period]}, as the agents reported it. Each unit is
          counted on its own.
        </Text>
        {body}
      </VStack>
    </SettingsCard>
  );
}

// Settings > Usage: everything about usage on one page — whether the
// nav panel shows the agents' quota, every agent's limits as it last reported
// them, and what was spent in a day, week or month.
export function UsageSettings({
  values,
  onChange,
  quotas,
  agentName,
  now,
  spend,
}: {
  /** Each agent's limits, as it last reported them. */
  quotas: AgentQuota[];
  /** An agent's name as the user has it now, else the fallback. */
  agentName: AgentName;
  now: number;
  spend: SpendReport;
} & PreferencesProps<"showUsageInSidebar" | "sidebarUsageAgents">) {
  return (
    <VStack gap={5}>
      <NavPanelCard values={values} onChange={onChange} />
      <LimitsCard
        quotas={quotas}
        agentName={agentName}
        now={now}
        values={values}
        onChange={onChange}
      />
      <SpendCard {...spend} agentName={agentName} />
    </VStack>
  );
}
