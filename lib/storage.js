import { get, put, BlobPreconditionFailedError } from '@vercel/blob'
import { WorkspaceError } from './workspace.js'

export function privateStore(env) {
  const { BLOB_STORE_ID: storeId, VERCEL_ENV: stage } = env
  if (!['preview', 'production'].includes(stage))
    throw new WorkspaceError(503, 'Workspace environment unavailable.')
  if (!storeId?.trim() || env.BLOB_READ_WRITE_TOKEN)
    throw new WorkspaceError(503, 'Private storage configuration unavailable.')
  // Fluid Compute supplies the short-lived identity in request context. The Blob SDK
  // resolves and refreshes it per operation. Never allow a static token fallback.
  const options = { access: 'private', storeId }
  const name = (key) => 'prooflink/v1/' + stage + '/' + key + '.json'
  return {
    async read(key) {
      const response = await get(name(key), { ...options, useCache: false })
      if (!response) return null
      if (response.statusCode !== 200 || !response.blob.etag)
        throw new WorkspaceError(503, 'Storage read unavailable.')
      return { value: await new Response(response.stream).json(), etag: response.blob.etag }
    },
    async write(key, value, etag) {
      try {
        await put(name(key), JSON.stringify(value), {
          ...options,
          contentType: 'application/json',
          addRandomSuffix: false,
          ...(etag ? { allowOverwrite: true, ifMatch: etag } : { allowOverwrite: false }),
        })
      } catch (e) {
        if (
          e instanceof BlobPreconditionFailedError ||
          /already exists|conflict|overwrite/i.test(e.message || '')
        )
          throw new WorkspaceError(
            409,
            'This action was already handled or the request changed. Refresh to view the latest state.',
          )
        throw new WorkspaceError(503, 'Could not save to private storage.')
      }
    },
  }
}
