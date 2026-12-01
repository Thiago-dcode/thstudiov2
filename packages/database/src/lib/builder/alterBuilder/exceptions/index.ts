import { DbException } from '../../../exceptions';

export class AlterBuilderException extends DbException {
  constructor(message: string) {
    super(message);
    this.name = 'AlterBuilderException';
  }
}
export class SchemaBuilderOperationNotAllowedException extends AlterBuilderException {
  constructor(message = 'Alter builder operation not allowed exception') {
    super(message);
    this.name = 'AlterBuilderOperationNotAllowedException';
  }
}
export class AlterBuilderNoActionsException extends AlterBuilderException {
  constructor(tableName: string) {
    super(
      `No actions queued for ALTER TABLE ${tableName}: chain an action (e.g. addColumn) before run()`,
    );
    this.name = 'AlterBuilderNoActionsException';
  }
}
