/** A starting point on the menu: a word to search for, filters to switch on, or both. The names are the menu's own filters. */
export interface Start { query?: string; on?: string[] }
export const FILTERS: [name: string, filter: object][] = [['Vegetarian', { veg_only: true }], ['Up to ₹200', { max_price: 200 }], ['Within 30 minutes', { max_eta_minutes: 30 }], ['Spicy', { min_spice: 3 }]];
export const asSearch = ({ query, on = [] }: Start) => ({ ...(query && { query }), ...Object.assign({}, ...FILTERS.filter(([n]) => on.includes(n)).map(([, f]) => f)), limit: 20 });

export interface Craving extends Start { label: string; picture: string }
/** Each city serves different food, so a craving is offered only where open restaurants can answer it, with a picture of a dish they sell. */
export function cravings(city: string): Craving[] {
  const north = ['Bengaluru', 'Delhi', 'Pune'].includes(city);
  const street = ['Bengaluru', 'Mumbai', 'Delhi', 'Pune'].includes(city);
  return [
    { label: 'Something spicy', picture: north ? 'Kadai Paneer' : 'Mysore Masala Dosa', on: ['Spicy'] },
    { label: 'Under ₹200', picture: street ? 'Pav Bhaji' : 'Lemon Rice', on: ['Up to ₹200'] },
    { label: 'Quick delivery', picture: street ? 'Pani Puri' : 'Masala Dosa', on: ['Within 30 minutes'] },
    ['Bengaluru', 'Pune'].includes(city) ? { label: 'Something light', picture: 'Idli Sambar', query: 'idli' } : { label: 'Something light', picture: 'Paneer Tikka Salad', query: 'healthy' },
    north ? { label: 'Sweet cravings', picture: 'Gulab Jamun', query: 'dessert' } : { label: 'A good biryani', picture: 'Veg Dum Biryani', query: 'biryani' },
  ];
}

/** "Good evening" by the clock of the person's own device. */
export const greeting = (hour: number): string => (hour >= 4 && hour < 12 ? 'Good morning' : hour >= 12 && hour < 17 ? 'Good afternoon' : hour >= 17 && hour < 23 ? 'Good evening' : 'Up late?');
