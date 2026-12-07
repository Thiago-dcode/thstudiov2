import { Schema } from '../lib/facades';

const up = async () => {
  await Schema.addEnumValue('LLM_USAGE_TYPE', 'VALIDATE_USER_REVIEW');
};

const down = async () => {
  // PostgreSQL cannot drop a single enum value without recreating the type.
};

export { up, down };
