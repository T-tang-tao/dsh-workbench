/** External project documents; uploads never create executable cases. */
export interface ProjectFile {
  name: string
  type: string
  size: number
  mtime: string
  revision: string
}
export interface FileView {
  projectId: string
  files: ProjectFile[]
  maxFileBytes: number
  maxChunkBytes: number
  /** Upper bound for one read response; absent means maxChunkBytes. */
  maxReadBytes?: number
}
export interface FileUploadBeginRequest { projectId: string; workspaceRoot?: string; name: string; size: number; type: string; sha256: string }
export interface FileUploadRequest { projectId: string; workspaceRoot?: string; uploadId: string }
export interface FileUploadChunkRequest extends FileUploadRequest { offset: number; data: string }
export interface FileUploadSession { uploadId: string; name: string; size: number; offset: number; expiresAt: string }
export interface FileReadRequest { projectId: string; workspaceRoot?: string; name: string; expectedRevision: string; offset: number; length?: number }
export interface FileDeleteRequest { projectId: string; workspaceRoot?: string; name: string; expectedRevision: string }
export interface FileChunk {
  name: string
  revision: string
  offset: number
  data: string
  nextOffset: number
  eof: boolean
}
