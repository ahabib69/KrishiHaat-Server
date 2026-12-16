export const CROP_CATEGORIES = ['Fruit', 'Vegetable', 'Rice & Grain', 'Fish', 'Honey & Dairy', 'Spice'] as const;
export type TCropCategory = (typeof CROP_CATEGORIES)[number];

export type TCrop = {
  name: string;
  category: TCropCategory;
  image: string;
  season: string;
  description: string;
  isActive: boolean;
  createdAt: Date;
};
