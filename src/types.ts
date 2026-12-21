export type Source = { title: string; url: string }
export type Stop = {
  id: string; name: string; lng: number; lat: number; radius: number
  coordVerified: boolean; text: string; sources: Source[]
}
export type Route = {
  id: string; name: string; kind: 'culture' | 'mountain'; summary: string
  distanceKm: number; minutes: number; stops: Stop[]
}
