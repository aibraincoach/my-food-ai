/** Fixed diagnostic vocabulary only. Never pass source errors or request data. */
export type ShareStep = 'read_link' | 'admin_client' | 'secret_digest' | 'lookup_keys' | 'key' | 'rpc' | 'dto_validation';
export type ShareErrorClass = 'ReadError' | 'AdminClientError' | 'SecretDigestError' | 'LookupKeyError' | 'KeyDerivationError' | 'AddressHashError' | 'RpcError' | 'InvalidDto' | 'not_configured' | 'no_ip';
const steps = new Set<ShareStep>(['read_link','admin_client','secret_digest','lookup_keys','key','rpc','dto_validation']);
const classes = new Set<ShareErrorClass>(['ReadError','AdminClientError','SecretDigestError','LookupKeyError','KeyDerivationError','AddressHashError','RpcError','InvalidDto','not_configured','no_ip']);
const defaults: Record<ShareStep, ShareErrorClass> = {read_link:'ReadError',admin_client:'AdminClientError',secret_digest:'SecretDigestError',lookup_keys:'LookupKeyError',key:'KeyDerivationError',rpc:'RpcError',dto_validation:'InvalidDto'};
class ReportedShareError extends Error {
  constructor(errorClass: ShareErrorClass){super(errorClass==='not_configured'?'Shared link encryption is not configured.':'Shared link operation failed.');this.name='ReportedShareError';}
}
export function shareDiagnostic(step: ShareStep, errorClass: ShareErrorClass): void {
  const safeStep = steps.has(step) ? step : 'read_link';
  const safeClass = classes.has(errorClass) ? errorClass : 'ReadError';
  try {console.error({share_read:safeStep,error:safeClass});} catch {/* Logging cannot change the public response. */}
}
/** A fresh fixed error per call suppresses duplicate logs through nested catches. */
export function reportedShareFailure(step: ShareStep, errorClass: ShareErrorClass): Error {
  shareDiagnostic(step,errorClass);return new ReportedShareError(errorClass);
}
export const isReportedShareFailure=(error:unknown):boolean=>error instanceof ReportedShareError;
export function reportShareReadFailure(error: unknown, step: ShareStep): void {
  if (!(error instanceof ReportedShareError)) shareDiagnostic(step,defaults[step]??'ReadError');
}
