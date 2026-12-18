import { authMongoClient, createBootstrapAuth } from '../../config/auth';
import {
  SINGLE_ADMIN_INDEX_NAME,
  type TAdminBootstrapDependencies,
} from './adminBootstrap';
import { User } from './user.model';

export const createAdminBootstrapDependencies = (): TAdminBootstrapDependencies => {
  const bootstrapAuth = createBootstrapAuth();
  const database = authMongoClient.db();

  const userReferences = (user: { _id: { toString: () => string } }) => ({
    $in: [user._id, user._id.toString()],
  });

  const findCredentialAccount = async (user: { _id: { toString: () => string } }) => {
    return database.collection('account').findOne(
      { userId: userReferences(user), providerId: 'credential' },
      { projection: { password: 1 } },
    );
  };

  const removeUnpromotedUser = async (id: string) => {
    const user = await User.findOne({ _id: id, role: 'user' }).select('_id').lean();

    if (!user) {
      return;
    }

    const userIds = userReferences(user);

    await Promise.all([
      database.collection('session').deleteMany({ userId: userIds }),
      database.collection('account').deleteMany({ userId: userIds }),
      User.deleteOne({ _id: user._id, role: 'user' }),
    ]);
  };

  return {
    countAdmins: () => User.countDocuments({ role: 'admin' }),
    ensureSingleAdminIndex: async () => {
      await User.collection.createIndex(
        { role: 1 },
        {
          unique: true,
          partialFilterExpression: { role: 'admin' },
          name: SINGLE_ADMIN_INDEX_NAME,
        },
      );
    },
    findUser: async (email) => {
      const user = await User.findOne({ email }).select('_id role').lean();

      return user ? { id: user._id.toString(), role: user.role } : null;
    },
    createBetterAuthUser: async (registration) => {
      const result = await bootstrapAuth.api.signUpEmail({ body: registration });
      const userId = result.user.id;

      try {
        const user = await User.findById(userId).select('_id role').lean();

        if (!user) {
          throw new Error('BetterAuth did not create the requested user.');
        }

        const account = await findCredentialAccount(user);

        return {
          id: user._id.toString(),
          role: user.role,
          hasCredentialAccount:
            typeof account?.password === 'string' &&
            account.password.length > 0 &&
            account.password !== registration.password,
        };
      } catch {
        try {
          await removeUnpromotedUser(userId);
        } catch {
          // Cleanup is best-effort; the caller reports a safe manual-recovery error.
        }

        throw new Error('Could not verify the BetterAuth-created account.');
      }
    },
    promoteToAdmin: async (id) => {
      const result = await User.updateOne(
        { _id: id, role: 'user' },
        { $set: { role: 'admin', isVerified: false, farmName: '' } },
      );

      return result.modifiedCount === 1;
    },
    verifyAdmin: async (id) => {
      const user = await User.findOne({ _id: id, role: 'admin' }).select('_id').lean();

      if (!user) {
        return false;
      }

      const account = await findCredentialAccount(user);

      return typeof account?.password === 'string' && account.password.length > 0;
    },
    removeUnpromotedUser,
  };
};
