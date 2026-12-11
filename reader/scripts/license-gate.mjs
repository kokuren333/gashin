// Keep the decision order and reasons aligned with worker-render/publish.py.
const permitted = new Set(['verified_permitted', 'verified_conditional']);
const hasUnknown = (value) => value === 'unknown'
  || (value !== null && typeof value === 'object' && Object.values(value).some(hasUnknown));
const hasText = (value) => typeof value === 'string' && value.trim().length > 0;

export function licenseGate(config, entry) {
  const status = entry?.status ?? 'unaudited';
  const licenses = [config.license ?? {}, entry?.license ?? {}];
  const policies = licenses.flatMap((license) => [license, license.materials?.questionText, license.materials?.answers]).filter(Boolean);
  const excludedSubjects = [...new Set(licenses.flatMap((license) => license.excludedSubjects ?? []))];
  const warnings = [];
  const block = (reason) => ({ status, reason, warnings, excludedSubjects });

  if (!permitted.has(status)) return block(`registry status: ${status}`);
  if (licenses.some((license) => license.reproduction === false || license.materials?.questionText?.reproduction === false)) {
    return block('question reproduction prohibited');
  }
  if (licenses.some((license) => license.materials?.answers?.reproduction === false)) {
    return block('answer reproduction prohibited');
  }
  if (policies.some((policy) => policy.modification === 'unknown')) return block('modification unknown');
  for (const value of ['unknown', 'prohibited']) {
    if (policies.some((policy) => policy.commercial_use === value)) return block(`commercial_use ${value}`);
  }
  if (licenses.some((license) => license.notification?.required === true || license.notification_required === true)
      && !licenses.some((license) => hasText(license.notification?.recordedAt))) {
    return block('required notification has no recordedAt');
  }
  if (policies.some((policy) => policy.reproduction === 'conditional') && !excludedSubjects.length
      && !licenses.some((license) => license.materials?.questionText?.reproduction === true)) {
    return block('conditional reproduction has no declared exclusions or material permissions');
  }
  if (licenses.some(hasUnknown)) return block('license contains unknown value');
  if (policies.some((policy) => policy.commercial_use === 'conditional')) warnings.push('commercial_use conditional');
  if (licenses.some((license) => hasText(license.purposeCondition))) warnings.push('purposeCondition applies');
  if (policies.some((policy) => policy.attribution_required === true)
      && !hasText(config.attribution?.sourceTemplate) && !hasText(config.attribution?.questionSourceTemplate)) {
    warnings.push('attribution required without attribution templates');
  }
  return { status, reason: null, warnings, excludedSubjects };
}

export function excludedBlock(config, excludedSubjects, block) {
  const subject = config.papers?.find((paper) => paper.id === block)?.subject;
  return excludedSubjects.find((item) => item === block || item === subject);
}
