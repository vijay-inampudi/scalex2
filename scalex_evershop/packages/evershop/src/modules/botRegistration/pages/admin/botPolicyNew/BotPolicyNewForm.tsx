import { Form } from '@components/common/form/Form.js';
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

interface Props {
  createBotPolicyApiUrl: string;
  botPolicyGridUrl: string;
  categories: { items: Category[] };
}

export default function BotPolicyNewForm({
  createBotPolicyApiUrl,
  botPolicyGridUrl,
  categories
}: Props) {
  const categoryOptions = (categories?.items ?? []).map((c) => ({
    value: c.categoryId,
    label: c.name
  }));

  return (
    <div className="flex flex-col gap-6">
      <PageHeading heading="New Bot Policy" backUrl={botPolicyGridUrl} />
      <Card>
        <CardContent>
          <Form
            id="botPolicyNewForm"
            method="POST"
            onSubmit={async (formData) => {
              const action_codes = collectActionCodes(formData as Record<string, unknown>);
              if (action_codes.length === 0) {
                toast.error(_('Select at least one allowed action'));
                throw new Error('validation');
              }
              try {
                const response = await axios.post(createBotPolicyApiUrl, {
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
                toast.success(_('Policy created'));
                window.location.href = botPolicyGridUrl;
              } catch (e: any) {
                const message = e?.response?.data?.error?.message || e.message;
                toast.error(message);
                throw e;
              }
            }}
            submitBtnText={_('Create Policy')}
          >
            <PolicyFormFields categoryOptions={categoryOptions} />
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
  query Query {
    createBotPolicyApiUrl: url(routeId: "createBotPolicy")
    botPolicyGridUrl: url(routeId: "botPolicyGrid")
    categories(filters: []) {
      items {
        categoryId
        name
      }
    }
  }
`;
