import { PageHeading } from '@components/admin/PageHeading.js';
import React from 'react';

export default function BotPolicyGridHeading() {
  return <PageHeading heading="Bot Policies" />;
}

export const layout = {
  areaId: 'content',
  sortOrder: 10
};
