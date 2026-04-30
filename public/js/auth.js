// Auth page logic is inline in index.html
// This file is reserved for any shared auth utilities

const checkAuthRedirect = () => {
  if (getToken()) window.location.href = '/pages/dashboard.html';
};
