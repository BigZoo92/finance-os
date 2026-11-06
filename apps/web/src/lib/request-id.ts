/** A visitor-supplied request id is kept only when short and plain: it ends up in every log line. */
const REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/

export const resolveRequestId = (request: Request) => {
  const provided = request.headers.get('x-request-id')?.trim()
  return provided && REQUEST_ID.test(provided) ? provided : crypto.randomUUID()
}
