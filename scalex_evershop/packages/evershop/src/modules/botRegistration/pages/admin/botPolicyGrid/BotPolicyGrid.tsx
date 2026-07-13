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

type BotPolicy = {
  uuid: string;
  name: string;
  description: string | null;
  isSystem: boolean;
  maxRequestsPerMinute: number;
  maxCartValue: number | null;
  adminReviewCartValueThreshold: number | null;
  actions: { actionCode: string }[];
  editUrl: string;
};

interface Props {
  botPolicies: BotPolicy[];
}

export default function BotPolicyGrid({ botPolicies = [] }: Props) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Bot Authorization Policies</CardTitle>
      </CardHeader>
      <CardContent>
        <Table>
          <TableHeader>
            <TableRow>
              <TableCell>Name</TableCell>
              <TableCell>Type</TableCell>
              <TableCell>Actions Granted</TableCell>
              <TableCell>Max Req/Min</TableCell>
              <TableCell>Max Cart Value</TableCell>
              <TableCell>Auto-Approve Under</TableCell>
            </TableRow>
          </TableHeader>
          <TableBody>
            {botPolicies.map((policy) => (
              <TableRow key={policy.uuid}>
                <TableCell>
                  <a
                    href={policy.editUrl}
                    className="text-primary hover:underline font-medium"
                  >
                    {policy.name}
                  </a>
                  {policy.description && (
                    <p className="text-xs text-gray-500 mt-1 max-w-xs">
                      {policy.description}
                    </p>
                  )}
                </TableCell>
                <TableCell>
                  <Badge variant={policy.isSystem ? 'default' : 'secondary'}>
                    {policy.isSystem ? 'System' : 'Custom'}
                  </Badge>
                </TableCell>
                <TableCell>{policy.actions.length}</TableCell>
                <TableCell>{policy.maxRequestsPerMinute}</TableCell>
                <TableCell>
                  {policy.maxCartValue !== null && policy.maxCartValue !== undefined
                    ? `$${policy.maxCartValue}`
                    : '—'}
                </TableCell>
                <TableCell>
                  {policy.adminReviewCartValueThreshold !== null &&
                  policy.adminReviewCartValueThreshold !== undefined
                    ? `$${policy.adminReviewCartValueThreshold}`
                    : 'Always requires confirmation'}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>

        {botPolicies.length === 0 && (
          <div className="flex w-full justify-center mt-6 text-gray-500">
            No policies found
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
    botPolicies {
      uuid
      name
      description
      isSystem
      maxRequestsPerMinute
      maxCartValue
      adminReviewCartValueThreshold
      actions {
        actionCode
      }
      editUrl
    }
  }
`;
