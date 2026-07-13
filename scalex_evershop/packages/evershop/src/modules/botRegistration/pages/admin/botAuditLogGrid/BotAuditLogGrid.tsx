import { GridPagination } from '@components/admin/grid/GridPagination';
import { Badge } from '@components/common/ui/Badge.js';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle
} from '@components/common/ui/Card.js';
import {
  Table,
  TableBody,
  TableCell,
  TableHeader,
  TableRow
} from '@components/common/ui/Table.js';
import React from 'react';

type LogRow = {
  botAuditLogId: number;
  actionCode: string | null;
  routeId: string;
  decision: string;
  reason: string;
  createdAt: { text: string } | null;
  botRegistration: { botName: string } | null;
};

type Collection = {
  items: LogRow[];
  total: number;
  currentFilters: { key: string; operation: string; value: string }[];
};

function DecisionBadge({ decision }: { decision: string }) {
  const variantMap: Record<string, 'success' | 'destructive' | 'warning' | 'default'> = {
    allow: 'success',
    block: 'destructive',
    require_confirmation: 'warning',
    error: 'destructive'
  };
  return <Badge variant={variantMap[decision] ?? 'default'}>{decision.replace('_', ' ')}</Badge>;
}

interface Props {
  botAuditLogs: Collection;
}

export default function BotAuditLogGrid({ botAuditLogs }: Props) {
  const { items = [], total = 0, currentFilters = [] } = botAuditLogs ?? {};
  const limit = 20;
  const page = parseInt(currentFilters.find((f) => f.key === 'page')?.value ?? '1', 10);

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bot Authorization Decisions</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableCell>Bot</TableCell>
              <TableCell>Action</TableCell>
              <TableCell>Route</TableCell>
              <TableCell>Decision</TableCell>
              <TableCell>Reason</TableCell>
              <TableCell>When</TableCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((log) => (
              <TableRow key={log.botAuditLogId}>
                <TableCell>{log.botRegistration?.botName ?? '—'}</TableCell>
                <TableCell>
                  {log.actionCode ? <code className="font-mono text-xs">{log.actionCode}</code> : '—'}
                </TableCell>
                <TableCell>{log.routeId}</TableCell>
                <TableCell>
                  <DecisionBadge decision={log.decision} />
                </TableCell>
                <TableCell className="max-w-sm text-xs text-gray-600">{log.reason}</TableCell>
                <TableCell>{log.createdAt?.text ?? '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {items.length === 0 && (
          <div className="flex w-full justify-center mt-6 text-gray-500">
            No audit log entries found
          </div>
        )}

        <GridPagination total={total} limit={limit} page={page} />
      </CardContent>
    </Card>
  );
}

export const layout = {
  areaId: 'content',
  sortOrder: 20
};

export const query = `
  query Query($filters: [FilterInput]) {
    botAuditLogs(filters: $filters) {
      items {
        botAuditLogId
        actionCode
        routeId
        decision
        reason
        createdAt {
          text
        }
        botRegistration {
          botName
        }
      }
      total
      currentFilters {
        key
        operation
        value
      }
    }
  }
`;

export const variables = `
{
  filters: getContextValue('filtersFromUrl')
}`;
