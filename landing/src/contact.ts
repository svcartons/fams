// Where "Request a pilot" goes. Set whatsapp (digits with country code, e.g. "919876543210") to send
// people to WhatsApp instead of email.
export const CONTACT = {
  whatsapp: '',
  email: 'svcartons2015@gmail.com',
  message: 'Hello, I would like a FAMS pilot for our factory.',
};

export const pilotHref = CONTACT.whatsapp
  ? `https://wa.me/${CONTACT.whatsapp.replace(/\D/g, '')}?text=${encodeURIComponent(CONTACT.message)}`
  : `mailto:${CONTACT.email}?subject=${encodeURIComponent('FAMS pilot')}&body=${encodeURIComponent(CONTACT.message)}`;
