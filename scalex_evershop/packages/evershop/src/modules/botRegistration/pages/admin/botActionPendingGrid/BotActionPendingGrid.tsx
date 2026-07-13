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
import { useAlertContext } from '@components/common/modal/Alert';
import { Button } from '@components/common/ui/Button.js';
import axios from 'axios';
import React, { useState } from 'react';

type PendingRow = {
  uuid: string;
  actionCode: string;
  cartValue: number | null;
  userConfirmStatus: string;
  adminReviewStatus: string;
  reviewApi: string;
  botRegistration: { botName: string; organizationName: string } | null;
};

type Collection = {
  items: PendingRow[];
  total: number;
};

function StatusBadge({ status }: { status: string }) {
  const variantMap: Record<string, 'success' | 'destructive' | 'warning' | 'default'> = {
    approved: 'success',
    confirmed: 'success',
    rejected: 'destructive',
    pending: 'warning',
    expired: 'destructive',
    not_required: 'default'
  };
  return <Badge variant={variantMap[status] ?? 'default'}>{status.replace('_', ' ')}</Badge>;
}

function ReviewActions({ row, onDone }: { row: PendingRow; onDone: () => void }) {
  const { openAlert, closeAlert } = useAlertContext();
  const [loading, setLoading] = useState(false);

  const act = (decision: 'approved' | 'rejected') => {
    openAlert({
      heading: `${decision === 'approved' ? 'Approve' : 'Reject'} this action?`,
      content: `Bot: ${row.botRegistration?.botName} — Action: ${row.actionCode}`,
      primaryAction: { title: 'Cancel', onAction: closeAlert, variant: 'secondary' },
      secondaryAction: {
        title: decision === 'approved' ? 'Approve' : 'Reject',
        variant: decision === 'approved' ? 'default' : 'destructive',
        onAction: async () => {
          setLoading(true);
          try {
            await axios.patch(row.reviewApi, { decision });
            closeAlert();
            onDone();
          } finally {
            setLoading(false);
          }
        }
      }
    });
  };

  if (row.adminReviewStatus !== 'pending') {
    return <span className="text-gray-400 text-xs italic">—</span>;
  }

  return (
    <div className="flex gap-2">
      <Button size="sm" variant="default" onClick={() => act('approved')} disabled={loading}>
        Approve
      </Button>
      <Button size="sm" variant="destructive" onClick={() => act('rejected')} disabled={loading}>
        Reject
      </Button>
    </div>
  );
}

interface Props {
  botActionPendings: Collection;
}

export default function BotActionPendingGrid({ botActionPendings }: Props) {
  const { items = [], total = 0 } = botActionPendings ?? {};
  const refresh = () => window.location.reload();

  return (
    <Card>
      <CardHeader>
        <CardTitle>Pending Admin Reviews ({total})</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableCell>Bot</TableCell>
              <TableCell>Action</TableCell>
              <TableCell>Cart Value</TableCell>
              <TableCell>Shopper Confirm</TableCell>
              <TableCell>Admin Review</TableCell>
              <TableCell>Actions</TableCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {items.map((row) => (
              <TableRow key={row.uuid}>
                <TableCell>
                  {row.botRegistration?.botName}{' '}
                  <span className="text-gray-400 text-xs">
                    ({row.botRegistration?.organizationName})
                  </span>
                </TableCell>
                <TableCell>
                  <code className="font-mono text-xs">{row.actionCode}</code>
                </TableCell>
                <TableCell>{row.cartValue !== null ? `$${row.cartValue}` : '—'}</TableCell>
                <TableCell>
                  <StatusBadge status={row.userConfirmStatus} />
                </TableCell>
                <TableCell>
                  <StatusBadge status={row.adminReviewStatus} />
                </TableCell>
                <TableCell>
                  <ReviewActions row={row} onDone={refresh} />
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {items.length === 0 && (
          <div className="flex w-full justify-center mt-6 text-gray-500">
            No bot actions awaiting review
          </div>
        )}
      </CardContent>
    </Card>
  );
}

export const layout = {
  areaId: 'content',
  sortOrder: 20
};

export const query = `
  query Query {
    botActionPendings(filters: [{ key: "status", operation: "eq", value: "awaiting_admin_review" }]) {
      items {
        uuid
        actionCode
        cartValue
        userConfirmStatus
        adminReviewStatus
        reviewApi
        botRegistration {
          botName
          organizationName
        }
      }
      total
    }
  }
`;
