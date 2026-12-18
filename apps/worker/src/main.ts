import { setLogProcessService } from '@repo/logging/config/logging';
import { installCriticalAlertMail } from '@repo/backend-lib/utils/critical-alert-mail';
import { bootstrap } from './core/bootstrap/bootstrap';
import { messageConsumers } from './jobs/message-consumers';
import { workerSchedules } from './jobs/schedules';

// Before anything logs: every line of this process, backend-lib's own included, goes under `worker/`.
// The service is read per line, so loggers built at import time pick it up too.
setLogProcessService('worker');
installCriticalAlertMail();

void bootstrap({ consumers: messageConsumers, schedules: workerSchedules });
