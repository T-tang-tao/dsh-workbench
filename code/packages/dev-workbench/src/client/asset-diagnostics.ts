export function splitAssetErrors(errors: readonly string[]) {
  const caseValidation: string[] = []
  const readErrors: string[] = []
  for (const problem of errors) {
    // This known catalogue error means the case was already read and validated.
    const target = /^case_id 格式不合规\s*[:：]/.test(problem.trim()) ? caseValidation : readErrors
    target.push(problem)
  }
  return { caseValidation, readErrors }
}
