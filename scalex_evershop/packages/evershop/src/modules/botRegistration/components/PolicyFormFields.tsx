import { InputField } from '@components/common/form/InputField.js';
import { TextareaField } from '@components/common/form/TextareaField.js';
import { NumberField } from '@components/common/form/NumberField.js';
import { CheckboxField } from '@components/common/form/CheckboxField.js';
import { ReactSelectField } from '@components/common/form/ReactSelectField.js';
import { _ } from '@evershop/evershop/lib/locale/translate/_';
import React from 'react';
import { ACTION_CATALOG, ACTION_CATEGORIES } from '../lib/actionCatalog.js';

export interface PolicyDefaultValues {
  name?: string;
  description?: string | null;
  max_requests_per_minute?: number;
  max_cart_value?: number | null;
  admin_review_cart_value_threshold?: number | null;
  allowed_category_ids?: number[];
  action_codes?: string[];
}

interface CategoryOption {
  value: number;
  label: string;
}

interface Props {
  defaultValues?: PolicyDefaultValues;
  categoryOptions: CategoryOption[];
}

export function actionFieldName(category: string): string {
  return `actions_${category}`;
}

/**
 * Reads the per-category CheckboxField arrays back out of submitted form data
 * and flattens them into the single action_codes array the API expects.
 */
export function collectActionCodes(formData: Record<string, unknown>): string[] {
  return ACTION_CATEGORIES.flatMap(
    (cat) => (formData[actionFieldName(cat.value)] as string[]) || []
  );
}

export default function PolicyFormFields({ defaultValues = {}, categoryOptions }: Props) {
  const grantedActionCodes = defaultValues.action_codes ?? [];

  return (
    <>
      <section className="mb-6">
        <h2 className="text-lg font-semibold mb-4 border-b border-gray-200 pb-2">
          {_('Policy Details')}
        </h2>
        <InputField
          name="name"
          label={_('Policy Name')}
          required
          placeholder={_('e.g. Trusted Partner')}
          defaultValue={defaultValues.name}
          validation={{ required: _('Policy name is required') }}
        />
        <div className="mt-4">
          <TextareaField
            name="description"
            label={_('Description')}
            placeholder={_('When should this policy be assigned to a bot?')}
            defaultValue={defaultValues.description ?? ''}
          />
        </div>
      </section>

      <section className="mb-6">
        <h2 className="text-lg font-semibold mb-4 border-b border-gray-200 pb-2">
          {_('Limits')}
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          <NumberField
            name="max_requests_per_minute"
            label={_('Max Requests / Minute')}
            required
            min={1}
            allowDecimals={false}
            defaultValue={defaultValues.max_requests_per_minute}
          />
          <NumberField
            name="max_cart_value"
            label={_('Max Cart Value')}
            helperText={_('Carts above this value are blocked outright. Leave empty for no cap.')}
            min={0}
            unit="$"
            defaultValue={defaultValues.max_cart_value ?? undefined}
          />
          <NumberField
            name="admin_review_cart_value_threshold"
            label={_('Admin Review Threshold')}
            helperText={_(
              'Orders always need shopper confirmation. Above this value, they also need admin review. Leave empty to never require admin review.'
            )}
            min={0}
            unit="$"
            defaultValue={defaultValues.admin_review_cart_value_threshold ?? undefined}
          />
        </div>
        <div className="mt-4">
          <ReactSelectField
            name="allowed_category_ids"
            label={_('Allowed Product Categories')}
            helperText={_('Leave empty to allow all categories.')}
            options={categoryOptions}
            isMulti
            defaultValue={defaultValues.allowed_category_ids ?? []}
          />
        </div>
      </section>

      <section className="mb-6">
        <h2 className="text-lg font-semibold mb-4 border-b border-gray-200 pb-2">
          {_('Allowed Actions')}
        </h2>
        <p className="text-sm text-gray-500 mb-3">
          {_('Select every action a bot on this policy is permitted to take.')}
        </p>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {ACTION_CATEGORIES.map((cat) => {
            const options = ACTION_CATALOG.filter((a) => a.category === cat.value).map(
              (a) => ({ value: a.actionCode, label: a.label })
            );
            const defaultChecked = options
              .map((o) => o.value)
              .filter((code) => grantedActionCodes.includes(code));
            return (
              <CheckboxField
                key={cat.value}
                name={actionFieldName(cat.value)}
                label={cat.label}
                options={options}
                defaultValue={defaultChecked}
              />
            );
          })}
        </div>
      </section>
    </>
  );
}
