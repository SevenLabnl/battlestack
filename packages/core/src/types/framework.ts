/** An id, a label, and the catalog of feature ids a project may carry. */
export interface Framework {
    id: string
    label: string
    description?: string
    /** Left out of prompts and listings. Its templates scaffold only when asked for by name. */
    preview?: boolean
    /** A catalog of what a project may carry, not of what this package registers. */
    supportedFeatures: string[]
}
