import AsyncStorage from '@react-native-async-storage/async-storage';
import type { SavedClothing } from '../types/clothing';
import { aiAuthorization } from './aiAuth';
import { API_URL } from './apiConfig';

export const MAX_TRIP_DAYS = 30;

export type TripLook = { title: string; note: string; sourceUrls: string[] };
export type TripPlan = {
  id: string;
  destination: string;
  days: number;
  style: string;
  looks: Record<number, TripLook>;
};

function tripKey(uid: string) {
  return `wardrobe-ai:trips:v1:${uid}`;
}

export async function loadTripPlans(uid: string): Promise<TripPlan[]> {
  const raw = await AsyncStorage.getItem(tripKey(uid));
  if (raw === null) return [];
  const plans: unknown = JSON.parse(raw);
  if (!Array.isArray(plans)) throw new Error('Trip plans could not be read.');
  return plans;
}

let pending: Promise<void> = Promise.resolve();

export function saveTripPlan(uid: string, plan: TripPlan): Promise<void> {
  const operation = pending.then(async () => {
    const plans = await loadTripPlans(uid);
    await AsyncStorage.setItem(tripKey(uid), JSON.stringify([plan, ...plans.filter(saved => saved.id !== plan.id)]));
  });
  pending = operation.catch(() => undefined);
  return operation;
}

export async function planTripLooks(
  plan: TripPlan,
  wardrobe: SavedClothing[],
  language: 'en' | 'ar' | 'sv',
): Promise<TripPlan['looks']> {
  const items = wardrobe.filter(item => item.status === 'owned').slice(0, 100);
  if (!items.length) throw new Error('Add clothes to your wardrobe to get Gemini suggestions.');
  const openDays = Array.from({ length: plan.days }, (_, index) => index + 1).filter(day => !plan.looks[day]);
  if (!openDays.length) return {};
  if (!API_URL) throw new Error('The Gemini backend is not configured.');
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(`${API_URL}/plan-trip-outfits`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: await aiAuthorization() },
      signal: controller.signal,
      body: JSON.stringify({
        destination: plan.destination,
        days: plan.days,
        style: plan.style,
        language,
        openDays,
        items: items.map(item => ({
          name: (item.name || item.subcategory || item.category || 'Wardrobe item').trim().slice(0, 120) || 'Wardrobe item',
          category: (item.subcategory || item.category || '').slice(0, 80),
          color: (item.color || '').slice(0, 80),
        })),
      }),
    });
    if (!response.ok) throw new Error('Gemini could not plan your outfits. Please try again.');
    const data = await response.json();
    if (!Array.isArray(data?.outfits) || data.outfits.length !== openDays.length) {
      throw new Error('Gemini returned an incomplete trip plan.');
    }
    const looks: TripPlan['looks'] = {};
    for (const outfit of data.outfits) {
      if (!outfit || !openDays.includes(outfit.day) || looks[outfit.day]
        || typeof outfit.title !== 'string' || typeof outfit.note !== 'string'
        || !Array.isArray(outfit.pieces) || !outfit.pieces.length || outfit.pieces.length > 8
        || new Set(outfit.pieces).size !== outfit.pieces.length
        || !outfit.pieces.every((id: number) => Number.isInteger(id) && id > 0 && id <= items.length)) {
        throw new Error('Gemini returned an invalid outfit.');
      }
      looks[outfit.day] = {
        title: outfit.title,
        note: outfit.note,
        sourceUrls: outfit.pieces.map((id: number) => items[id - 1].sourceUrl),
      };
    }
    return looks;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('Gemini took too long. Please try again.');
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}
