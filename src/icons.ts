// Clay-style illustrations of categories, subcategories and ways to add a purchase (assets/icons, 256 px).
// Masters at 512 px are kept in design/icons.
import type { ImageSourcePropType } from 'react-native';
import type { Category, Subcategory } from './domain';

export const categoryArt: Record<Category, ImageSourcePropType> = {
  groceries: require('../assets/icons/groceries.png'),
  cafe: require('../assets/icons/cafe.png'),
  home: require('../assets/icons/home.png'),
  bills: require('../assets/icons/bills.png'),
  transport: require('../assets/icons/transport.png'),
  health: require('../assets/icons/health.png'),
  kids: require('../assets/icons/kids.png'),
  clothes: require('../assets/icons/clothes.png'),
  leisure: require('../assets/icons/leisure.png'),
  pets: require('../assets/icons/pets.png'),
  beauty: require('../assets/icons/beauty.png'),
  travel: require('../assets/icons/travel.png'),
  gifts: require('../assets/icons/gifts.png'),
  other: require('../assets/icons/other.png'),
};

export const subcategoryArt: Record<Subcategory, ImageSourcePropType> = {
  produce: require('../assets/icons/g-produce.png'),
  meat: require('../assets/icons/g-meat.png'),
  dairy: require('../assets/icons/g-dairy.png'),
  bakery: require('../assets/icons/g-bakery.png'),
  pantry: require('../assets/icons/g-pantry.png'),
  sweets: require('../assets/icons/g-sweets.png'),
  drinks: require('../assets/icons/g-drinks.png'),
  frozen: require('../assets/icons/g-frozen.png'),
  other: require('../assets/icons/g-other.png'),
};

export const sourceArt = {
  manual: require('../assets/icons/source-manual.png'),
  statement: require('../assets/icons/source-statement.png'),
  receipt: require('../assets/icons/source-receipt.png'),
  budget: require('../assets/icons/budget.png'),
} satisfies Record<string, ImageSourcePropType>;
