import { setPageMetaInfo } from '../../../../cms/services/pageMetaInfo.js';
import { setContextValue } from '../../../../graphql/services/contextHelper.js';
import type { EvershopRequest } from '../../../../../types/request.js';
import type { EvershopResponse } from '../../../../../types/response.js';

export default (request: EvershopRequest, response: EvershopResponse, next) => {
  const { uuid } = request.params as { uuid: string };
  setPageMetaInfo(request, {
    title: 'Edit Bot Policy',
    description: 'Edit a reusable authorization tier for bots'
  });
  setContextValue(request, 'botPolicyUuid', uuid);
  next();
};
