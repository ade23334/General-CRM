import { publicProcedure, router } from "../../trpc/trpc.js";

export const systemRouter = router({
  health: publicProcedure.query(async ({ ctx }) => {
    await ctx.prisma.$queryRaw`SELECT 1`;
    return { status: "ok" as const, time: new Date() };
  }),
});
