import { Badge } from '@components/common/ui/Badge.js';
import { Button } from '@components/common/ui/Button.js';
import { Card, CardContent, CardHeader, CardTitle } from '@components/common/ui/Card.js';
import { _ } from '@evershop/evershop/lib/locale/translate/_';
import axios from 'axios';
import React, { useState } from 'react';
import { toast } from 'react-toastify';

type BotActionPending = {
  uuid: string;
  actionCode: string;
  cartValue: number | null;
  requiresUserConfirm: boolean;
  requiresAdminReview: boolean;
  userConfirmStatus: string;
  adminReviewStatus: string;
  expiresAt: { text: string } | string | null;
  respondApi: string;
  botRegistration: { botName: string; organizationName: string } | null;
};

interface Props {
  botActionPending: BotActionPending;
}

function StatusBadge({ status }: { status: string }) {
  const variantMap: Record<string, 'success' | 'destructive' | 'warning' | 'default'> = {
    confirmed: 'success',
    approved: 'success',
    rejected: 'destructive',
    pending: 'warning',
    expired: 'destructive',
    not_required: 'default'
  };
  return <Badge variant={variantMap[status] ?? 'default'}>{status.replace('_', ' ')}</Badge>;
}

export default function BotConfirmPage({ botActionPending }: Props) {
  const [status, setStatus] = useState(botActionPending?.userConfirmStatus);
  const [loading, setLoading] = useState(false);

  if (!botActionPending) {
    return (
      <div className="flex flex-col items-center py-10 px-4">
        <Card className="w-full max-w-lg">
          <CardContent>
            <p className="text-red-500 py-4">{_('Confirmation request not found.')}</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  const respond = async (decision: 'confirmed' | 'rejected') => {
    setLoading(true);
    try {
      await axios.patch(botActionPending.respondApi, { decision });
      setStatus(decision);
      toast.success(_('Response recorded'));
    } catch (e: any) {
      toast.error(e?.response?.data?.error?.message ?? _('Failed to record response'));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex flex-col items-center py-10 px-4">
      <div className="w-full max-w-lg">
        <Card>
          <CardHeader>
            <CardTitle>{_('Confirm Bot Action')}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="flex flex-col gap-3 text-sm">
              <div className="flex justify-between">
                <span className="text-gray-500">{_('Bot')}</span>
                <span className="font-medium">
                  {botActionPending.botRegistration?.botName} (
                  {botActionPending.botRegistration?.organizationName})
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">{_('Action')}</span>
                <code className="font-mono">{botActionPending.actionCode}</code>
              </div>
              {botActionPending.cartValue !== null && (
                <div className="flex justify-between">
                  <span className="text-gray-500">{_('Cart Value')}</span>
                  <span className="font-medium">${botActionPending.cartValue}</span>
                </div>
              )}
              <div className="flex justify-between items-center">
                <span className="text-gray-500">{_('Your response')}</span>
                <StatusBadge status={status} />
              </div>
              {botActionPending.requiresAdminReview && (
                <div className="flex justify-between items-center">
                  <span className="text-gray-500">{_('Admin review')}</span>
                  <StatusBadge status={botActionPending.adminReviewStatus} />
                </div>
              )}
            </div>

            {status === 'pending' && (
              <div className="flex gap-3 mt-6">
                <Button variant="default" onClick={() => respond('confirmed')} disabled={loading}>
                  {_('Approve')}
                </Button>
                <Button variant="destructive" onClick={() => respond('rejected')} disabled={loading}>
                  {_('Reject')}
                </Button>
              </div>
            )}

            {status !== 'pending' && (
              <p className="text-xs text-gray-400 mt-6">
                {_('This confirmation has already been resolved.')}
              </p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}

export const layout = {
  areaId: 'content',
  sortOrder: 10
};

export const query = `
  query Query($uuid: String!) {
    botActionPending(uuid: $uuid) {
      uuid
      actionCode
      cartValue
      requiresUserConfirm
      requiresAdminReview
      userConfirmStatus
      adminReviewStatus
      respondApi
      botRegistration {
        botName
        organizationName
      }
    }
  }
`;

export const variables = `
{
  uuid: getContextValue('pendingUuid')
}`;
