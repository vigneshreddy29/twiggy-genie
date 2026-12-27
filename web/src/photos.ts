/**
 * Pictures of each kind of dish, with the credit its licence asks for. Kept in web/public/dishes, resized to 500 pixels.
 * A dish without a photo of that same dish is left out on purpose: a wrong picture could mislead someone with an allergy.
 */
export interface Picture { file: string; author: string; licence: string; page: string }
export const PHOTOS: Record<string, Picture> = {
  'Mysore Masala Dosa': { file: 'mysore-masala-dosa.webp', author: 'Sunnya343', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Mysore_masala_dosa_in_Mysuru,_July_2013.jpg' },
  'Chettinad Chicken': { file: 'chettinad-chicken.webp', author: 'M N Swarna', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Chettinad_Chicken_Fry-Home-AndhraPradesh-005.jpg' },
  'Rava Upma': { file: 'rava-upma.webp', author: 'Thamizhpparithi Maari', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:A_photo_of_Upma.jpg' },
  'Idli Sambar': { file: 'idli-sambar-2.webp', author: 'Dr. Raju Kasambe', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Idli_Sambar_Food_by_Ms_Ujwala_Kasambe_DSCN9744_(3).jpg' },
  'Medu Vada': { file: 'medu-vada.webp', author: 'Lubnakarim06', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Medu_Vada.JPG' },
  'Masala Dosa': { file: 'masala-dosa.webp', author: 'Yakshitha', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Masala_Dosa_2023.jpg' },
  'Lemon Rice': { file: 'lemon-rice.webp', author: 'Radhikapavan', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Chitranna_and_Payasa.jpg' },
  'Veg Manchurian': { file: 'veg-manchurian.webp', author: 'Harsha K R from Bangalore, India', licence: 'CC BY-SA 2.0', page: 'https://commons.wikimedia.org/wiki/File:Gobi_Manchurian.jpg' },
  'Kung Pao Chicken': { file: 'kung-pao-chicken.webp', author: 'Steven G. Johnson', licence: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Kung-pao-shanghai.jpg' },
  'Chilli Paneer': { file: 'chilli-paneer.webp', author: 'Gpkp', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Paneer_Chilli,_Bengaluru_(2026)_02.jpg' },
  'Schezwan Fried Rice': { file: 'schezwan-fried-rice.webp', author: 'Thamizhpparithi Maari', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Schezwan_fried_rice.jpg' },
  'Egg Fried Rice': { file: 'egg-fried-rice.webp', author: 'ProjectManhattan', licence: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Egg_fried_rice.jpg' },
  'Veg Hakka Noodles': { file: 'veg-hakka-noodles.webp', author: 'Farhana Sayyed', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Hakka_Noodles_Veg.jpg' },
  'Paneer Biryani': { file: 'paneer-biryani.webp', author: 'Kasyap', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Panner_Vegetable_Hyderabad_Biryani.jpg' },
  'Egg Biryani': { file: 'egg-biryani.webp', author: 'Ravi Dwivedi', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Hyderabadi_egg_biryani.jpg' },
  'Veg Dum Biryani': { file: 'veg-dum-biryani.webp', author: 'Phadke09', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Vegetable_Biryani_IMG_001.jpg' },
  'Mutton Biryani': { file: 'mutton-biryani.webp', author: 'Bhaskaranaidu', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Mutton_biryani.JPG' },
  'Hyderabadi Chicken Biryani': { file: 'hyderabadi-chicken-biryani.webp', author: 'Garrett Ziegler from New York, United States', licence: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Hyderabadi_Chicken_Biryani.jpg' },
  'Pav Bhaji': { file: 'pav-bhaji.webp', author: 'Rupali Banarase', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Bambayya_Pav_bhaji.jpg' },
  'Vada Pav': { file: 'vada-pav.webp', author: 'Rutvi Mistry', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Vada_Pav-Indian_street_food.JPG' },
  'Pani Puri': { file: 'pani-puri.webp', author: 'Sruthi612', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Pani_Puri1.JPG' },
  'Dabeli': { file: 'dabeli.webp', author: 'Kanikatwl', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Daabeli.JPG' },
  'Bhel Puri': { file: 'bhel-puri.webp', author: 'Barry Pousman from New York, NY', licence: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Behael_Puri_(6105489342).jpg' },
  'Chicken Kathi Roll': { file: 'chicken-kathi-roll.webp', author: 'kspoddar', licence: 'CC BY-SA 2.0', page: 'https://commons.wikimedia.org/wiki/File:Kathiroll.jpg' },
  'Paneer Tikka Salad': { file: 'paneer-tikka-salad.webp', author: 'Shikharkrati3119', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Home_made_Paneer_Tikka_prepared_in_air_frier.jpg' },
  'Millet Khichdi': { file: 'millet-khichdi.webp', author: 'Rpande', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Dall_Khichdi.jpg' },
  'Rasmalai': { file: 'rasmalai.webp', author: 'Shaharbano', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Ras_Malai_2.JPG' },
  'Peanut Chikki': { file: 'peanut-chikki.webp', author: 'Zeel Patel', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Peanut_Chikki.JPG' },
  'Gulab Jamun': { file: 'gulab-jamun.webp', author: 'Sapra5379', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Gulab-jamun-wallpaper-1.jpg' },
  'Chocolate Brownie': { file: 'chocolate-brownie.webp', author: 'Ɱ', licence: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Chocolatebrownie.JPG' },
  'Jeera Rice': { file: 'jeera-rice.webp', author: 'Sonia Goyal', licence: 'CC BY-SA 2.0', page: 'https://commons.wikimedia.org/wiki/File:Jeera-rice.JPG' },
  'Chole Bhature': { file: 'chole-bhature.webp', author: 'Dheerajk88', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Chole_Bhature_from_Nagpur.JPG' },
  'Dal Makhani': { file: 'dal-makhani.webp', author: 'Radhikamprabhu82', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Punjabi_style_Dal_Makhani.jpg' },
  'Aloo Paratha': { file: 'aloo-paratha.webp', author: 'Nithyasrm', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Triangle_paratha_(cropped).JPG' },
  'Rogan Josh': { file: 'rogan-josh.webp', author: 'Spice Eats', licence: 'CC BY 3.0', page: 'https://commons.wikimedia.org/wiki/File:Rogan_Josh_Kashmiri.jpg' },
  'Butter Chicken': { file: 'butter-chicken.webp', author: 'Yuvraj Singh 97', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Butter_Chicken_%26_Butter_Naan_-_Home_-_Chandigarh_-_India_-_0006.jpg' },
  'Paneer Butter Masala': { file: 'paneer-butter-masala.webp', author: 'Charvi Kakwani', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Paneer_Makhani_Veggie.jpeg' },
  'Kadai Paneer': { file: 'kadai-paneer.webp', author: 'Yummy O Yummy', licence: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Kadai_Paneer_(15913018051).jpg' },
  'Veg Thali (Coastal)': { file: 'veg-thali-coastal.webp', author: 'GracinhaMarco Abundo', licence: 'CC BY 2.0', page: 'https://commons.wikimedia.org/wiki/File:Vegetarian_Curry.jpeg' },
  'Prawn Curry': { file: 'prawn-curry.webp', author: 'DreamyFlutura11', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Prawn_and_okra_curry.jpg' },
  'Fruit Custard': { file: 'fruit-custard.webp', author: 'Deepesh chadha', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Fruit_custard.JPG' },
};

/** A second picture of the same kind of dish, so that a long menu does not repeat one photo. The same rule: only a photo of that very dish. */
export const MORE: Record<string, Picture> = {
  'Idli Sambar': { file: 'idli-sambar.webp', author: 'Soumya dey at English Wikipedia', licence: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Idli_Sambar.JPG' },
  'Gulab Jamun': { file: 'gulab-jamun-2.webp', author: 'Fatimahope', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Mouth_watering_Gulab_Jamun.jpg' },
  'Veg Dum Biryani': { file: 'veg-dum-biryani-2.webp', author: 'Miansari66', licence: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Vegetable_Biryani.JPG' },
  'Butter Chicken': { file: 'butter-chicken-2.webp', author: 'Thamizhpparithi Maari', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:A_shot_of_butter_chicken_masala.jpg' },
  'Paneer Butter Masala': { file: 'paneer-butter-masala-2.webp', author: 'Gaurav Nemade', licence: 'CC BY-SA 2.0', page: 'https://commons.wikimedia.org/wiki/File:Paneer_Butter_Masala_Combo_(45995013941).jpg' },
  'Kadai Paneer': { file: 'kadai-paneer-2.webp', author: 'Acoomar', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Kadai_Paneer.JPG' },
  'Chole Bhature': { file: 'chole-bhature-2.webp', author: 'Kanikatwl', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Chole_bhature.jpg' },
  'Rasmalai': { file: 'rasmalai-2.webp', author: 'Priyam1307', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Mouthwatering_rasmalai.jpg' },
  'Dal Makhani': { file: 'dal-makhani-2.webp', author: 'Miansari66', licence: 'CC0', page: 'https://commons.wikimedia.org/wiki/File:Dal_Makhani..JPG' },
  'Chilli Paneer': { file: 'chilli-paneer-2.webp', author: 'Kavaljeet Singh', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Chilli_Paneer_with_onion_capsicum_and_green_chillies.jpg' },
  'Bhel Puri': { file: 'bhel-puri-2.webp', author: 'Vivekpat30', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Olive-bhel-puri-served-in-traditional-newspaper-cone.jpg' },
  'Rava Upma': { file: 'rava-upma-2.webp', author: 'Mdsmds0', licence: 'CC BY-SA 4.0', page: 'https://commons.wikimedia.org/wiki/File:Rava_Upma_(Suji_or_Semolina_Upma).JPG' },
  'Mutton Biryani': { file: 'mutton-biryani-2.webp', author: 'Number55', licence: 'CC BY-SA 3.0', page: 'https://commons.wikimedia.org/wiki/File:Mutton_Biryani.jpg' },
};

/** "Pav Bhaji (Large)" is a size of Pav Bhaji. */
const kindOf = (name: string) => name.replace(/ \((?:Regular|Large|Combo|Special)\)$/, '');
/** The first few of a ranked list, but different foods before second sizes of the same one. The best match stays first. */
export function varied<D extends { name: string }>(dishes: D[], count: number): D[] {
  const firsts = dishes.filter((d, i) => dishes.findIndex((x) => kindOf(x.name) === kindOf(d.name)) === i);
  return [...firsts, ...dishes.filter((d) => !firsts.includes(d))].slice(0, count);
}

/**
 * The picture for a dish. The dish's own number decides which one when there are two, so a dish keeps its picture on every screen and after every reload.
 * Sizes such as "(Large)" show the same dish.
 */
export function pictureOf(name: string, dishId = ''): Picture | undefined {
  const kind = kindOf(name);
  return (Number(dishId.replace(/\D/g, '')) % 2 ? MORE[kind] : undefined) ?? PHOTOS[kind];
}
