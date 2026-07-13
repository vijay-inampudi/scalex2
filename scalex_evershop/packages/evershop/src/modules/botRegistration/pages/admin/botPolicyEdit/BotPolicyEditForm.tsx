import { Form } from '@components/common/form/Form.js';
import { Badge } from '@components/common/ui/Badge.js';
import { Card, CardContent } from '@components/common/ui/Card.js';
import { PageHeading } from '@components/admin/PageHeading.js';
import { _ } from '@evershop/evershop/lib/locale/translate/_';
import axios from 'axios';
import React from 'react';
import { toast } from 'react-toastify';
import PolicyFormFields, {
  collectActionCodes
} from '../../../components/PolicyFormFields.js';

interface Category {
  categoryId: number;
  name: string;
}

interface BotPolicy {
  uuid: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  maxRequestsPerMinute: number;
  maxCartValue: number | null;
  adminReviewCartValueThreshold: number | null;
  allowedCategoryIds: number[];
  actions: { actionCode: string }[];
  updateApi: string;
}

interface Props {
  botPolicy: BotPolicy;
  botPolicyGridUrl: string;
  categories: { items: Category[] };
}

export default function BotPolicyEditForm({
  botPolicy,
  botPolicyGridUrl,
  categories
}: Props) {
  if (!botPolicy) {
    return (
      <Card>
        <CardContent>
          <p className="text-red-500 py-4">Policy not found.</p>
        </CardContent>
      </Card>
    );
  }

  const categoryOptions = (categories?.items ?? []).map((c) => ({
    value: c.categoryId,
    label: c.name
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeading
        heading={`Edit Policy: ${botPolicy.name}`}
        backUrl={botPolicyGridUrl}
      />

      {botPolicy.isSystem && (
        <div className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-md p-3">
          <Badge variant="default" className="mr-2">
            System
          </Badge>
          {_('This is a built-in policy used as a default suggestion at registration. Editing it changes behavior for every bot currently assigned to it.')}
        </div>
      )}

      <Card>
        <CardContent>
          <Form
            id="botPolicyEditForm"
            method="POST"
            onSubmit={async (formData) => {
              const action_codes = collectActionCodes(formData as Record<string, unknown>);
              if (action_codes.length === 0) {
                toast.error(_('Select at least one allowed action'));
                throw new Error('validation');
              }
              try {
                const response = await axios.patch(botPolicy.updateApi, {
                  name: (formData as any).name,
                  description: (formData as any).description || undefined,
                  max_requests_per_minute: (formData as any).max_requests_per_minute,
                  max_cart_value: (formData as any).max_cart_value ?? undefined,
                  admin_review_cart_value_threshold:
                    (formData as any).admin_review_cart_value_threshold ?? undefined,
                  allowed_category_ids: (formData as any).allowed_category_ids ?? [],
                  action_codes
                });
                if (response.data?.error) {
                  toast.error(response.data.error.message);
                  throw new Error(response.data.error.message);
                }
                toast.success(_('Policy updated'));
              } catch (e: any) {
                const message = e?.response?.data?.error?.message || e.message;
                toast.error(message);
                throw e;
              }
            }}
            submitBtnText={_('Save Policy')}
          >
            <PolicyFormFields
              categoryOptions={categoryOptions}
              defaultValues={{
                name: botPolicy.name,
                description: botPolicy.description,
                max_requests_per_minute: botPolicy.maxRequestsPerMinute,
                max_cart_value: botPolicy.maxCartValue,
                admin_review_cart_value_threshold: botPolicy.adminReviewCartValueThreshold,
                allowed_category_ids: botPolicy.allowedCategoryIds,
                action_codes: botPolicy.actions.map((a) => a.actionCode)
              }}
            />
          </Form>
        </CardContent>
      </Card>
    </div>
  );
}

export const layout = {
  areaId: 'content',
  sortOrder: 10
};

export const query = `
  query Query($uuid: String!) {
    botPolicy(uuid: $uuid) {
      uuid
      name
      description
      isSystem
      maxRequestsPerMinute
      maxCartValue
      adminReviewCartValueThreshold
      allowedCategoryIds
      actions {
        actionCode
      }
      updateApi
    }
    botPolicyGridUrl: url(routeId: "botPolicyGrid")
    categories(filters: []) {
      items {
        categoryId
        name
      }
    }
  }
`;

export const variables = `
{
  uuid: getContextValue('botPolicyUuid')
}`;
