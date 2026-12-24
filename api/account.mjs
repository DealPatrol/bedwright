import { features, json, fail, getUser, deleteAuthUser } from './_lib.mjs';

// Deletes the signed-in person's account and everything stored with it (App Store rule 5.1.1(v)).
export async function DELETE(request) {
  if (!features().auth) return fail(503, 'not_set_up', 'Accounts are not switched on yet.');
  const user = await getUser(request);
  if (!user) return fail(401, 'sign_in', 'Sign in first.');
  await deleteAuthUser(user.id);
  return json({ deleted: true });
}
