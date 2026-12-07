/** Wire contracts shared by the server and the web app. */

export interface HealthResponse {
  node: string
  git: { version: string }
  llm: { configured: boolean; model: string }
  cacheDir: string
}
