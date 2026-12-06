// Tiny JSON-schema builders shared by every service's command registry.
export const str = (description, extra = {}) => ({ type: 'string', description, ...extra });
export const num = (description, extra = {}) => ({ type: 'number', description, ...extra });
export const bool = (description) => ({ type: 'boolean', description });
export const arr = (items, description) => ({ type: 'array', items, description });
export const obj = (properties, required = []) => ({ type: 'object', properties, required, additionalProperties: false });
export const enumOf = (values, description) => ({ type: 'string', enum: values, description });
