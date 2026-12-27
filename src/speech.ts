/**
 * The sentences that code writes instead of the AI, in English and in Hinglish. Names, prices, times and the server's own
 * reasons are the same in both, so a translation can never change a fact.
 */

/** Common Hindi words in Latin letters. Words that are also English ("do", "main", "mat", "the") or part of a dish's name are left out. */
const HINDI = /\b(?:haan|haanji|nahi|nahin|nhi|kar|karo|karna|kardo|karke|dikhao|dikha|batao|bata|dena|dijiye|chahiye|mujhe|mera|meri|mere|hai|hain|hoon|kya|kuch|koi|aur|bhi|ke|ka|ki|ko|se|mein|andar|zyada|wala|wali|wale|mangwa|mangwao|mangao|bhej|bhejo|pehle|jaldi|ek|teekha|meetha|khana|nashta|naashta|sasta|accha|acha|yaar|theek|thik|abhi|kitna|kitne|kitni|kaunsa|kahan|hata|hatao|lekin|sirf|bilkul|kaise|rupaye|lagega|isko|usko)\b/i;
export const speaksHinglish = (text: string): boolean => HINDI.test(text);

interface Place { restaurant_name: string }
interface Preview extends Place { items: { quantity: number; name: string }[]; total: number; eta_minutes: number; address: string; over_budget: boolean }
interface Order extends Place { order_id: string; eta_minutes: number }
interface Dish extends Place { name: string; price: number; eta_minutes: number }
const items = (p: Preview) => p.items.map((i) => `${i.quantity} × ${i.name}`).join(', ');
const offers = (dishes: Dish[], from: string) => dishes.map((d) => (from === 'se' ? `${d.name} ₹${d.price}, ${d.restaurant_name} se` : `${d.name} for ₹${d.price} from ${d.restaurant_name}`));

const ENGLISH = {
  preview: (p: Preview) => `Here is your order from ${p.restaurant_name}: ${items(p)}. Total ₹${p.total}, about ${p.eta_minutes} minutes, to ${p.address}.`
    + `${p.over_budget ? ' This is above your usual budget.' : ''} Shall I place it? Reply yes to confirm.`,
  placed: (o: Order) => `Order placed. Thanks for ordering with Twiggy Genie! ${o.restaurant_name} has it, and it should arrive in about ${o.eta_minutes} minutes. Your order number is ${o.order_id}.`,
  large: (total: number) => `This is a large order: ₹${total}. Are you sure? Reply yes once more to place it.`,
  notPlaced: (reason: string) => `I did not place the order. ${reason} Ask me to preview it again when you are ready.`,
  nuts: 'I will avoid both peanuts and tree nuts.',
  exact: (d: Dish) => `To be exact: ${d.name} is ₹${d.price} from ${d.restaurant_name}, about ${d.eta_minutes} minutes.`,
  tryThese: (dishes: Dish[]) => `You could try ${offers(dishes, 'from').join(' or ')}.`,
  cheapest: (d: Dish) => `The cheapest dish you can have is ${offers([d], 'from')[0]}, which is above your limit. Would you like it?`,
  cutOff: 'Sorry, my answer was cut off. Please ask me again.',
  notCaught: 'Sorry, I did not catch that. What would you like to eat?',
  circles: 'I am going round in circles. Could you tell me a dish or cuisine you want?',
  failed: 'Genie could not answer just now. Your cart is saved and nothing was ordered. Please try again.',
  interrupted: (orderId: string) => `Your order ${orderId} was placed, but Genie was interrupted. There is no need to order again.`,
  withoutAi: (matched: boolean, dishes: Dish[]) => `The AI is busy, so I searched the menu without it. ${matched ? 'These match' : 'Nothing matched exactly, but these fit'} your saved diet and allergies:\n`
    + dishes.map((d) => `${d.name}, ₹${d.price}, from ${d.restaurant_name}\n`).join('')
    + 'I have not added or ordered anything. Add one from the menu, or ask me again in a few minutes.',
};
const HINGLISH: typeof ENGLISH = {
  preview: (p) => `Yeh raha aapka order, ${p.restaurant_name} se: ${items(p)}. Total ₹${p.total}, lagbhag ${p.eta_minutes} minute, ${p.address} par.`
    + `${p.over_budget ? ' Yeh aapke usual budget se zyada hai.' : ''} Order place karun? Confirm karne ke liye "haan" likhiye.`,
  placed: (o) => `Order place ho gaya. ${o.restaurant_name} ko mil gaya hai, lagbhag ${o.eta_minutes} minute mein aa jayega. Aapka order number hai ${o.order_id}.`,
  large: (total) => `Yeh bada order hai: ₹${total}. Pakka? Place karne ke liye ek baar aur "haan" likhiye.`,
  notPlaced: (reason) => `Maine order place nahi kiya. ${reason} Jab ready hon, mujhse dobara preview maangiye.`,
  nuts: 'Peanuts aur tree nuts, dono avoid honge.',
  exact: (d) => `Sahi jaankari: ${d.name} ₹${d.price} ka hai, ${d.restaurant_name} se, lagbhag ${d.eta_minutes} minute.`,
  tryThese: (dishes) => `Aap yeh le sakte hain: ${offers(dishes, 'se').join(', ya ')}.`,
  cheapest: (d) => `Aapke liye sabse sasti dish hai ${offers([d], 'se')[0]}. Yeh aapki limit se upar hai. Chahiye?`,
  cutOff: 'Sorry, mera jawab beech mein ruk gaya. Please dobara poochiye.',
  notCaught: 'Sorry, samajh nahi aaya. Aap kya khana chahenge?',
  circles: 'Mujhe theek se samajh nahi aa raha. Koi dish ya cuisine bataiye?',
  failed: 'Genie abhi jawab nahi de paya. Aapka cart saved hai aur kuch order nahi hua. Please dobara try kijiye.',
  interrupted: (orderId) => `Aapka order ${orderId} place ho gaya hai, lekin Genie beech mein ruk gaya. Dobara order karne ki zaroorat nahi hai.`,
  withoutAi: (matched, dishes) => `AI abhi busy hai, isliye maine uske bina menu search kiya. ${matched ? 'Yeh dishes' : 'Exact match nahi mila, lekin yeh dishes'} aapki saved diet aur allergies ke hisaab se hain:\n`
    + dishes.map((d) => `${d.name}, ₹${d.price}, ${d.restaurant_name} se\n`).join('')
    + 'Maine kuch add ya order nahi kiya. Menu se add kijiye, ya thodi der mein dobara poochiye.',
};
export const phrases = (hinglish: boolean): typeof ENGLISH => (hinglish ? HINGLISH : ENGLISH);
