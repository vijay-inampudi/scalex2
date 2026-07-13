import { Badge } from '@components/common/ui/Badge.js';
import { Button } from '@components/common/ui/Button.js';
import { Checkbox } from '@components/common/ui/Checkbox.js';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@components/common/ui/Dialog.js';
import { Input } from '@components/common/ui/Input.js';
import { Label } from '@components/common/ui/Label.js';
import { _ } from '@evershop/evershop/lib/locale/translate/_';
import axios from 'axios';
import React, { useEffect, useMemo, useState } from 'react';
import { toast } from 'react-toastify';
import { ACTION_CATALOG, ACTION_CATEGORIES } from '../../../lib/actionCatalog.js';

export interface BotPolicySummary {
  botPolicyId: number;
  name: string;
  isSystem: boolean;
  maxRequestsPerMinute: number;
  maxCartValue: number | null;
  adminReviewCartValueThreshold: number | null;
  allowedCategoryIds?: number[];
  actions: { actionCode: string }[];
}

interface BotSummary {
  botName: string;
  organizationName: string;
  botType: string | null;
  requestedCategories: string[];
  accessExpiresAt: string | null;
  updateAuthorizationApi: string;
}

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  bot: BotSummary;
  policies: BotPolicySummary[];
  initialPolicyId: number | null;
  createBotPolicyApiUrl: string;
  mode: 'approve' | 'edit';
  onApprove?: () => Promise<void>;
  onSaved: () => void;
}

function setsEqual(actionCodes: string[], toggles: Set<string>): boolean {
  if (actionCodes.length !== toggles.size) return false;
  return actionCodes.every((code) => toggles.has(code));
}

function suggestedPolicyName(categories: string[]): string {
  if (categories.includes('checkout')) return 'Full Commerce Agent';
  if (categories.includes('cart')) return 'Cart Builder';
  return 'Discovery Only';
}

export default function AuthorizationConfigModal({
  open,
  onOpenChange,
  bot,
  policies,
  initialPolicyId,
  createBotPolicyApiUrl,
  mode,
  onApprove,
  onSaved
}: Props) {
  const initialPolicy = useMemo(() => {
    if (initialPolicyId) {
      return policies.find((p) => p.botPolicyId === initialPolicyId) ?? null;
    }
    const name = suggestedPolicyName(bot.requestedCategories ?? []);
    return policies.find((p) => p.name === name) ?? policies[0] ?? null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPolicyId, policies]);

  const [selectedPolicyId, setSelectedPolicyId] = useState<number | null>(
    initialPolicy?.botPolicyId ?? null
  );
  const [actionToggles, setActionToggles] = useState<Set<string>>(
    new Set(initialPolicy?.actions.map((a) => a.actionCode) ?? [])
  );
  const [expiresAt, setExpiresAt] = useState<string>(
    bot.accessExpiresAt ? bot.accessExpiresAt.slice(0, 10) : ''
  );
  const [newPolicyName, setNewPolicyName] = useState('');
  const [saving, setSaving] = useState(false);

  // Controlled dialog stays mounted between opens — reset local state each time it opens.
  useEffect(() => {
    if (open) {
      setSelectedPolicyId(initialPolicy?.botPolicyId ?? null);
      setActionToggles(new Set(initialPolicy?.actions.map((a) => a.actionCode) ?? []));
      setExpiresAt(bot.accessExpiresAt ? bot.accessExpiresAt.slice(0, 10) : '');
      setNewPolicyName('');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const matchingPolicy = useMemo(
    () =>
      policies.find((p) => setsEqual(p.actions.map((a) => a.actionCode), actionToggles)) ?? null,
    [policies, actionToggles]
  );

  const basePolicyForLimits =
    policies.find((p) => p.botPolicyId === selectedPolicyId) ?? initialPolicy ?? null;

  const toggleAction = (code: string) => {
    setActionToggles((prev) => {
      const next = new Set(prev);
      if (next.has(code)) {
        next.delete(code);
      } else {
        next.add(code);
      }
      return next;
    });
  };

  const applyPolicyPreset = (policyIdValue: string) => {
    const policy = policies.find((p) => String(p.botPolicyId) === policyIdValue);
    setSelectedPolicyId(policy?.botPolicyId ?? null);
    setActionToggles(new Set(policy?.actions.map((a) => a.actionCode) ?? []));
  };

  const canSave = matchingPolicy !== null || newPolicyName.trim() !== '';

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    try {
      let policyIdToAssign = matchingPolicy?.botPolicyId ?? null;

      if (!matchingPolicy) {
        const created = await axios.post(createBotPolicyApiUrl, {
          name: newPolicyName.trim(),
          description: `Custom policy created for ${bot.botName}`,
          max_requests_per_minute: basePolicyForLimits?.maxRequestsPerMinute ?? 30,
          max_cart_value: basePolicyForLimits?.maxCartValue ?? null,
          admin_review_cart_value_threshold: basePolicyForLimits?.adminReviewCartValueThreshold ?? null,
          allowed_category_ids: basePolicyForLimits?.allowedCategoryIds ?? [],
          action_codes: Array.from(actionToggles)
        });
        policyIdToAssign = created.data?.data?.botPolicyId;
      }

      if (mode === 'approve' && onApprove) {
        await onApprove();
      }

      await axios.patch(bot.updateAuthorizationApi, {
        policy_id: policyIdToAssign,
        access_expires_at: expiresAt || null
      });

      toast.success(_('Authorization saved'));
      onOpenChange(false);
      onSaved();
    } catch (e: any) {
      toast.error(e?.response?.data?.error?.message ?? _('Failed to save authorization'));
    } finally {
      setSaving(false);
    }
  };

  const primaryLabel = matchingPolicy
    ? mode === 'approve'
      ? _('Approve & Assign "${name}"', { name: matchingPolicy.name })
      : _('Assign "${name}"', { name: matchingPolicy.name })
    : mode === 'approve'
    ? _('Approve, Create Policy & Assign')
    : _('Create Policy & Assign');

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{_('Configure Bot Authorization')}</DialogTitle>
        </DialogHeader>

        {/* Bot summary */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm bg-gray-50 border rounded-md p-3 mb-4">
          <div>
            <span className="text-gray-500">{_('Bot')}</span>{' '}
            <span className="font-medium">{bot.botName}</span>
          </div>
          <div>
            <span className="text-gray-500">{_('Organization')}</span>{' '}
            <span className="font-medium">{bot.organizationName}</span>
          </div>
          <div>
            <span className="text-gray-500">{_('Type')}</span>{' '}
            <span className="font-medium">{bot.botType ?? '—'}</span>
          </div>
          <div className="flex items-center gap-1 flex-wrap">
            <span className="text-gray-500">{_('Requested')}</span>
            {(bot.requestedCategories ?? []).map((c) => (
              <Badge key={c} variant="outline">
                {c}
              </Badge>
            ))}
          </div>
        </div>

        {/* Policy preset picker */}
        <div className="mb-4">
          <Label className="mb-1 block">{_('Start from Policy')}</Label>
          <select
            className="w-full border border-gray-300 rounded-md p-2 text-sm"
            value={selectedPolicyId ?? ''}
            onChange={(e) => applyPolicyPreset(e.target.value)}
          >
            <option value="">{_('— Custom / none —')}</option>
            {policies.map((p) => (
              <option key={p.botPolicyId} value={p.botPolicyId}>
                {p.name} {p.isSystem ? '(System)' : '(Custom)'}
              </option>
            ))}
          </select>
          <p className="text-xs text-gray-400 mt-1">
            {_('Picking a policy resets the toggles below to its actions — you can still adjust them individually.')}
          </p>
        </div>

        {/* Action toggles grouped by category */}
        <div className="mb-4">
          <Label className="mb-2 block">{_('Allowed Actions')}</Label>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {ACTION_CATEGORIES.map((cat) => (
              <div key={cat.value} className="border rounded-md p-3">
                <p className="text-xs font-semibold text-gray-500 uppercase mb-2">{cat.label}</p>
                <div className="flex flex-col gap-2">
                  {ACTION_CATALOG.filter((a) => a.category === cat.value).map((action) => (
                    <div key={action.actionCode} className="flex items-center gap-2">
                      <Checkbox
                        checked={actionToggles.has(action.actionCode)}
                        onCheckedChange={() => toggleAction(action.actionCode)}
                      />
                      <span className="text-sm">{action.label}</span>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Match status */}
        {matchingPolicy ? (
          <div className="mb-4 text-sm text-green-700 bg-green-50 border border-green-200 rounded-md p-2">
            {_('✓ Matches policy "${name}"', { name: matchingPolicy.name })}
          </div>
        ) : (
          <div className="mb-4 text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3">
            <p className="mb-2">{_('⚠ Custom combination — doesn\'t match any existing policy.')}</p>
            <Label className="mb-1 block">{_('New Policy Name')}</Label>
            <Input
              value={newPolicyName}
              onChange={(e) => setNewPolicyName(e.target.value)}
              placeholder={_('e.g. Trusted Partner')}
            />
          </div>
        )}

        {/* Expiry */}
        <div className="mb-2">
          <Label className="mb-1 block">{_('Access Expires (optional)')}</Label>
          <input
            type="date"
            className="border border-gray-300 rounded-md p-2 text-sm"
            value={expiresAt}
            onChange={(e) => setExpiresAt(e.target.value)}
          />
        </div>

        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={saving}>
            {_('Cancel')}
          </Button>
          <Button variant="default" onClick={save} disabled={saving || !canSave}>
            {primaryLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
