import { Card } from "@astryxdesign/core/Card";
import { EmptyState } from "@astryxdesign/core/EmptyState";
import { Grid } from "@astryxdesign/core/Grid";
import { HStack } from "@astryxdesign/core/HStack";
import { Icon } from "@astryxdesign/core/Icon";
import {
  SegmentedControl,
  SegmentedControlItem,
} from "@astryxdesign/core/SegmentedControl";
import { Skeleton } from "@astryxdesign/core/Skeleton";
import { Switch } from "@astryxdesign/core/Switch";
import { Table, type TableColumn } from "@astryxdesign/core/Table";
import { Text } from "@astryxdesign/core/Text";
import { VStack } from "@astryxdesign/core/VStack";
import * as stylex from "@stylexjs/stylex";
import { ChartColumn, Gauge, PanelLeft } from "lucide-react";
import { useState } from "react";
import { usePreference, useSetPreferences } from "@/data/preferences";
import { useQuotaSnapshots, useUsageReport } from "@/data/usage";
import { formatAmount } from "@/features/chat/usageFigures";
import QuotaDetails from "@/features/usage/QuotaDetails";
import {
  AI_CREDITS,
  type BreakdownRow,
  PERIOD_LABELS,
  type Period,
  PREMIUM_REQUESTS,
  periodRange,
  summarizeSpend,
} from "@/features/usage/spend";
import { useAgentName } from "@/features/usage/useAgentName";
import Chart from "@/ui/Chart";
import { SettingsCard, SettingsRow } from "../SettingsCard";

const styles = stylex.create({
  tileValue: { fontVariantNumeric: "tabular-nums" },
});

const TURNS = "turns";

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

function SidebarCard() {
  const isShown = usePreference("showUsageInSidebar");
  const setPreferences = useSetPreferences();
  return (
    <SettingsCard title="Sidebar">
      <SettingsRow
        title="Show usage in the sidebar"
        icon={PanelLeft}
        description="A small card per agent above Settings, with a bar for each of its main limits. Hover a card for the details."
        control={
          <Switch
            label="Show usage in the sidebar"
            isLabelHidden
            value={isShown}
            onChange={(showUsageInSidebar) =>
              setPreferences({ showUsageInSidebar })
            }
          />
        }
      />
    </SettingsCard>
  );
}

function LimitsCard() {
  const snapshots = useQuotaSnapshots();
  const agentName = useAgentName();
  return (
    <SettingsCard title="Limits">
      {snapshots.length === 0 ? (
        <VStack padding={4}>
          <EmptyState
            isCompact
            icon={<Icon icon={Gauge} color="secondary" />}
            title="No limits reported yet"
            description="An agent that reports its account's limits shows them here once a chat with it starts."
          />
        </VStack>
      ) : (
        snapshots.map((s) => (
          // Compact: a small heading, then a tight row per meter.
          <VStack key={s.agentId} paddingInline={4} paddingBlock={3} gap={1.5}>
            <Text type="supporting" weight="medium">
              {agentName(s.agentId, s.agentLabel)}
            </Text>
            <QuotaDetails snapshot={s} />
          </VStack>
        ))
      )}
    </SettingsCard>
  );
}

function SpendCard() {
  const [period, setPeriod] = useState<Period>("week");
  // Fixed while the page is open: the range's ends are whole hours or days.
  const [now] = useState(() => Date.now());
  const range = periodRange(period, now);
  const { rows, isLoading, error } = useUsageReport(range.from, range.to);
  const summary = summarizeSpend(rows, range);
  const agentName = useAgentName();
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
      renderCell: (r) =>
        r.projectName ?? (r.projectId ? "Removed project" : "No project"),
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
        title="Nothing spent in this period"
        description="Turns show up here as agents report their usage, including chats that were cleared or deleted since."
      />
    );
  } else {
    body = (
      <VStack gap={4}>
        <Grid columns={{ minWidth: 140 }} gap={2}>
          {[...summary.units, TURNS].map((unit) => (
            <Card key={unit} padding={3}>
              <VStack gap={0.5}>
                <Text type="supporting" color="secondary">
                  {unitName(unit)}
                </Text>
                <Text size="xl" weight="medium" xstyle={styles.tileValue}>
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
        <HStack justify="between" vAlign="center" gap={2}>
          <SegmentedControl
            label="Period"
            size="sm"
            value={period}
            onChange={(v) => setPeriod(v as Period)}
          >
            <SegmentedControlItem label="Day" value="day" />
            <SegmentedControlItem label="Week" value="week" />
            <SegmentedControlItem label="Month" value="month" />
          </SegmentedControl>
          <Text type="supporting" color="secondary">
            {PERIOD_LABELS[period]}, as the agents reported it. Each unit is
            counted on its own.
          </Text>
        </HStack>
        {body}
      </VStack>
    </SettingsCard>
  );
}

// Settings > Usage: everything about usage on one page — whether the
// sidebar shows the agents' quota, every agent's limits as it last reported
// them, and what was spent in a day, week or month (`db::usage_report`).
export default function UsageSettingsTab() {
  return (
    <VStack gap={5}>
      <SidebarCard />
      <LimitsCard />
      <SpendCard />
    </VStack>
  );
}
