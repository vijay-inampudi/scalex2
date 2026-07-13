import { PageHeading } from '@components/admin/PageHeading.js';
import React from 'react';

export default function BotAuditLogGridHeading() {
  return <PageHeading heading="Bot Audit Log" />;
}

export const layout = {
  areaId: 'content',
  sortOrder: 10
};
