import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, ScrollView, TextInput, View } from 'react-native';
import * as Crypto from 'expo-crypto';
import { Text } from '../components/AppTypography';
import { BrandColors } from '../constants/brand';
import { storageAccount } from '../services/firebaseClient';
import { useLanguage } from '../services/i18n';
import { loadSavedOutfits, type SavedOutfit } from '../services/outfitStorage';
import { loadTripPlans, MAX_TRIP_DAYS, planTripLooks, saveTripPlan, type TripLook, type TripPlan } from '../services/tripPlans';
import { loadClothing } from '../services/wardrobeStorage';
import { styles } from '../styles/outfitStyles';
import type { SavedClothing } from '../types/clothing';

function Action({ label, onPress, disabled = false }: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
}) {
  return <Pressable
    accessibilityRole="button"
    accessibilityState={{ disabled }}
    disabled={disabled}
    onPress={onPress}
    style={[styles.smallButton, disabled && { opacity: 0.5 }]}
  >
    <Text style={styles.smallButtonText}>{label}</Text>
  </Pressable>;
}

export default function TripPlannerScreen() {
  const { language } = useLanguage();
  const [uid, setUid] = useState('');
  const [trips, setTrips] = useState<TripPlan[]>([]);
  const [wardrobe, setWardrobe] = useState<SavedClothing[]>([]);
  const [savedOutfits, setSavedOutfits] = useState<SavedOutfit[]>([]);
  const [selected, setSelected] = useState<TripPlan | null>(null);
  const [destination, setDestination] = useState('');
  const [days, setDays] = useState('3');
  const [style, setStyle] = useState('');
  const [choosingDay, setChoosingDay] = useState<number | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    let active = true;
    async function load() {
      try {
        const account = await storageAccount();
        if (!account) throw new Error('Sign in to plan a trip.');
        const [plans, items, outfits] = await Promise.all([
          loadTripPlans(account.uid), loadClothing(), loadSavedOutfits(),
        ]);
        if (!active) return;
        setUid(account.uid);
        setTrips(plans);
        setWardrobe(items.filter(item => item.status === 'owned'));
        setSavedOutfits(outfits);
      } catch {
        if (active) setError('Could not load your trips and wardrobe.');
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => { active = false; };
  }, []);

  async function persistTrip(makePlan: () => Promise<TripPlan>, message: string) {
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const plan = await makePlan();
      if ((await storageAccount())?.uid !== uid) throw new Error('Your account changed. Please reopen the trip planner.');
      await saveTripPlan(uid, plan);
      setTrips(previous => [plan, ...previous.filter(trip => trip.id !== plan.id)]);
      setSelected(plan);
      setChoosingDay(null);
      setNotice(message);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'Could not save your trip.');
    } finally {
      setBusy(false);
    }
  }

  async function createTrip(withGemini: boolean) {
    const dayCount = Number(days);
    if (!destination.trim() || !/^\d+$/.test(days) || dayCount < 1 || dayCount > MAX_TRIP_DAYS) {
      setError(`Enter a destination and a whole number from 1 to ${MAX_TRIP_DAYS} days.`);
      return;
    }
    if (withGemini && !style.trim()) {
      setError('Tell Gemini which style you want first.');
      return;
    }
    const plan: TripPlan = {
      id: Crypto.randomUUID(),
      destination: destination.trim(),
      days: dayCount,
      style: style.trim(),
      looks: {},
    };
    await persistTrip(async () => ({
      ...plan,
      looks: withGemini ? await planTripLooks(plan, wardrobe, language) : {},
    }), withGemini ? 'Trip and Gemini outfits saved.' : 'Trip saved.');
  }

  function updateDay(plan: TripPlan, day: number, look?: TripLook) {
    const looks = { ...plan.looks };
    if (look) looks[day] = look;
    else delete looks[day];
    void persistTrip(async () => ({ ...plan, looks }), look ? `Outfit for day ${day} saved.` : `Outfit removed from day ${day}.`);
  }

  const ownedByUrl = new Map(wardrobe.map(item => [item.sourceUrl, item]));
  const availableLooks = savedOutfits.filter(look => look.outfit.sourceUrls.every(url => ownedByUrl.has(url)));
  const hasOpenDays = selected && Object.keys(selected.looks).length < selected.days;

  return <ScrollView
    style={styles.container}
    contentContainerStyle={styles.content}
    contentInsetAdjustmentBehavior="automatic"
    keyboardShouldPersistTaps="handled"
  >
    <View style={styles.hero}>
      <Text style={styles.heroTitle}>{selected?.destination ?? 'Plan a trip'}</Text>
      <Text style={styles.heroSubtitle}>
        {selected ? `${selected.days} ${selected.days === 1 ? 'day' : 'days'}${selected.style ? ` · ${selected.style}` : ''}`
          : 'Save outfits for each day, or let Gemini build a plan from your wardrobe.'}
      </Text>
    </View>
    {loading && <ActivityIndicator accessibilityLabel="Loading trips" color={BrandColors.charcoal} />}
    {!!error && <Text accessibilityRole="alert" style={{ color: BrandColors.error }}>{error}</Text>}
    {!!notice && <Text accessibilityLiveRegion="polite">{notice}</Text>}
    {busy && <ActivityIndicator accessibilityLabel="Working on your trip" color={BrandColors.charcoal} />}
    {!!uid && !selected && <>
      {trips.length > 0 && <View style={styles.savedSection}>
        <Text style={styles.sectionTitle}>Saved trips</Text>
        {trips.map(trip => <Action
          key={trip.id}
          label={`${trip.destination} · ${trip.days} ${trip.days === 1 ? 'day' : 'days'}`}
          disabled={busy}
          onPress={() => { setSelected(trip); setError(''); setNotice(''); }}
        />)}
      </View>}
      <View style={styles.setupCard}>
        <Text style={styles.sectionTitle}>New trip</Text>
        <View style={styles.field}>
          <Text style={styles.label}>Where are you travelling?</Text>
          <TextInput accessibilityLabel="Destination" style={styles.input} placeholder="e.g. Paris, France"
            editable={!busy} maxLength={100} value={destination} onChangeText={setDestination} />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>How many days?</Text>
          <TextInput accessibilityLabel="Number of days" style={styles.input} keyboardType="number-pad"
            editable={!busy} maxLength={2} value={days} onChangeText={setDays} />
        </View>
        <View style={styles.field}>
          <Text style={styles.label}>What style would you like?</Text>
          <TextInput accessibilityLabel="Outfit style" style={styles.input} placeholder="e.g. Modest city outfits"
            editable={!busy} maxLength={160} value={style} onChangeText={setStyle} />
          <Text style={styles.fieldHint}>Add a style if you want Gemini suggestions.</Text>
        </View>
        <View style={styles.occasionRow}>
          <Action label="Save empty trip" disabled={busy} onPress={() => void createTrip(false)} />
          <Action label="Plan and save with Gemini" disabled={busy} onPress={() => void createTrip(true)} />
        </View>
      </View>
    </>}
    {selected && <>
      <View style={styles.occasionRow}>
        <Action label="All trips" disabled={busy} onPress={() => {
          setSelected(null); setChoosingDay(null); setError(''); setNotice('');
        }} />
        {hasOpenDays && !!selected.style && <Action label="Fill empty days with Gemini" disabled={busy}
          onPress={() => void persistTrip(async () => ({
            ...selected,
            looks: { ...selected.looks, ...await planTripLooks(selected, wardrobe, language) },
          }), 'Gemini outfits saved.')} />}
      </View>
      {Array.from({ length: selected.days }, (_, index) => {
        const day = index + 1;
        const look = selected.looks[day];
        return <View style={styles.savedSection} key={day}>
          <Text style={styles.sectionTitle}>Day {day}</Text>
          {look ? <>
            <Text style={styles.savedTitle}>{look.title}</Text>
            <View style={[styles.savedImages, { flexWrap: 'wrap' }]}>
              {look.sourceUrls.map(url => {
                const item = ownedByUrl.get(url);
                const name = item?.name || item?.subcategory || item?.category || 'Item no longer in wardrobe';
                return <View key={url} style={{ maxWidth: 130, gap: 4 }}>
                  {!!item?.imageUrl && <Image source={{ uri: item.imageUrl }} style={styles.savedImage}
                    resizeMode="cover" accessibilityLabel={name} />}
                  <Text style={styles.savedPieces}>{name}</Text>
                </View>;
              })}
            </View>
            {!!look.note && <Text style={styles.sectionSubtitle}>{look.note}</Text>}
          </> : <Text style={styles.sectionSubtitle}>No outfit planned.</Text>}
          <View style={styles.occasionRow}>
            <Action label={choosingDay === day ? 'Close saved outfits' : 'Choose saved outfit'} disabled={busy}
              onPress={() => setChoosingDay(choosingDay === day ? null : day)} />
            {!!look && <Action label="Clear day" disabled={busy} onPress={() => updateDay(selected, day)} />}
          </View>
          {choosingDay === day && (availableLooks.length ? availableLooks.map(saved => <Action
            key={saved.id} label={`${saved.outfit.title} · ${saved.occasion}`} disabled={busy}
            onPress={() => updateDay(selected, day, {
              title: saved.outfit.title,
              note: '',
              sourceUrls: saved.outfit.sourceUrls,
            })}
          />) : <Text style={styles.sectionSubtitle}>Save a look from your wardrobe to choose it here.</Text>)}
        </View>;
      })}
    </>}
  </ScrollView>;
}
